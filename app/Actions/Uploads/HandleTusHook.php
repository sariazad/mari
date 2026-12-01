<?php

namespace App\Actions\Uploads;

use App\Media\Contracts\ObjectStore;
use App\Media\StorageKeys;
use App\Models\Asset;
use App\Models\UploadTicket;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use InvalidArgumentException;

/**
 * tusd HTTP hooks (v2 protocol).
 *
 *  pre-create : validate the ticket, size and file type; force the upload ID
 *               to the pre-allocated asset ULID so the client never chooses
 *               a storage key.
 *  post-finish: server-side copy uploads/tus/{id} → originals/{ulid}/source.ext,
 *               remove the tus objects, register the asset, start the pipeline.
 *
 * @see https://tus.github.io/tusd/advanced-topics/hooks/
 */
class HandleTusHook
{
    public function __construct(
        private readonly ObjectStore $store,
        private readonly IngestStoredOriginal $ingest,
    ) {}

    /**
     * @param  array<string, mixed>  $payload
     * @return array<string, mixed> hook response body
     */
    public function __invoke(array $payload): array
    {
        return match ($payload['Type'] ?? null) {
            'pre-create' => $this->preCreate($payload['Event']['Upload'] ?? []),
            'post-finish' => $this->postFinish($payload['Event']['Upload'] ?? []),
            default => [],
        };
    }

    /** @param array<string, mixed> $upload */
    private function preCreate(array $upload): array
    {
        $meta = $upload['MetaData'] ?? [];
        $ticket = $this->ticket($meta['ticket'] ?? null);

        if (! $ticket) {
            return self::reject(403, __('mari.upload.ticket_invalid'));
        }

        try {
            StorageKeys::extensionFromFilename($meta['filename'] ?? $meta['name'] ?? $ticket->original_filename);
        } catch (InvalidArgumentException) {
            return self::reject(415, __('mari.upload.type_not_allowed'));
        }

        $size = (int) ($upload['Size'] ?? 0);
        $sizeIsDeferred = (bool) ($upload['SizeIsDeferred'] ?? false);

        if (! $sizeIsDeferred && ($size <= 0 || $size > (int) config('mari.uploads.max_bytes'))) {
            return self::reject(413, __('mari.upload.too_large'));
        }

        if ($ticket->started_at !== null) {
            return self::reject(409, __('mari.upload.ticket_used'));
        }

        $ticket->forceFill(['started_at' => now()])->save();

        return [
            'ChangeFileInfo' => [
                'ID' => $ticket->asset_id,
            ],
        ];
    }

    /** @param array<string, mixed> $upload */
    private function postFinish(array $upload): array
    {
        $meta = $upload['MetaData'] ?? [];
        $token = $meta['ticket'] ?? null;

        if (! is_string($token) || $token === '') {
            return [];
        }

        $ticket = UploadTicket::query()->where('token_hash', UploadTicket::hashToken($token))->first();

        if (! $ticket) {
            Log::warning('tus post-finish without a known ticket', ['upload' => $upload['ID'] ?? null]);

            return [];
        }

        // tusd retries hooks: a second delivery for a consumed ticket is a no-op.
        if ($ticket->consumed_at !== null || Asset::query()->whereKey($ticket->asset_id)->exists()) {
            return [];
        }

        $uploadKey = (string) ($upload['Storage']['Key'] ?? '');
        if ($uploadKey === '' || ! str_starts_with($uploadKey, 'tus/')) {
            Log::error('tus post-finish without a storage key', ['upload' => $upload]);

            return [];
        }

        $filename = $ticket->original_filename ?: ($meta['filename'] ?? $meta['name'] ?? 'source.mp4');
        $extension = StorageKeys::extensionFromFilename($filename);
        $originalKey = StorageKeys::original($ticket->asset_id, $extension);
        $size = (int) ($upload['Size'] ?? 0) ?: $this->store->size('uploads', $uploadKey);

        $this->store->copy('uploads', $uploadKey, 'originals', $originalKey);

        DB::transaction(function () use ($ticket, $originalKey, $filename, $size): void {
            $locked = UploadTicket::query()->whereKey($ticket->getKey())->lockForUpdate()->first();
            if ($locked->consumed_at !== null) {
                return;
            }

            ($this->ingest)(
                assetId: $ticket->asset_id,
                item: $ticket->item,
                sourceKey: $originalKey,
                originalFilename: $filename,
                sizeBytes: $size,
                userId: $ticket->user_id,
                label: $ticket->label,
            );

            $locked->forceFill(['consumed_at' => now()])->save();
        });

        $this->store->delete('uploads', $uploadKey);
        $this->store->delete('uploads', $uploadKey.'.info');

        return [];
    }

    private function ticket(mixed $token): ?UploadTicket
    {
        if (! is_string($token) || strlen($token) < 20) {
            return null;
        }

        return UploadTicket::query()
            ->usable()
            ->where('token_hash', UploadTicket::hashToken($token))
            ->first();
    }

    private static function reject(int $status, string $message): array
    {
        return [
            'RejectUpload' => true,
            'HTTPResponse' => [
                'StatusCode' => $status,
                'Body' => json_encode(['message' => $message], JSON_UNESCAPED_UNICODE),
                'Header' => ['Content-Type' => 'application/json; charset=utf-8'],
            ],
        ];
    }
}
