<?php

namespace App\Actions\Uploads;

use App\Media\StorageKeys;
use App\Models\Item;
use App\Models\UploadTicket;
use App\Models\User;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;

/**
 * Grants a browser permission to upload exactly one file for one item.
 * Returns the plain token (sent as tus metadata "ticket").
 */
class IssueUploadTicket
{
    /**
     * @throws AuthorizationException|ValidationException
     */
    public function __invoke(Item $item, User $user, string $filename, int $size, ?string $label = null): string
    {
        Gate::forUser($user)->authorize('upload', \App\Models\Asset::class);
        Gate::forUser($user)->authorize('update', $item);

        try {
            StorageKeys::extensionFromFilename($filename);
        } catch (InvalidArgumentException) {
            throw ValidationException::withMessages(['file' => __('mari.upload.type_not_allowed')]);
        }

        if ($size <= 0 || $size > (int) config('mari.uploads.max_bytes')) {
            throw ValidationException::withMessages(['file' => __('mari.upload.too_large')]);
        }

        $token = Str::random(48);

        UploadTicket::create([
            'token_hash' => UploadTicket::hashToken($token),
            'asset_id' => strtolower((string) Str::ulid()),
            'item_id' => $item->getKey(),
            'user_id' => $user->getKey(),
            'label' => $label ? Str::limit(trim($label), 120, '') : null,
            'original_filename' => Str::limit(basename($filename), 250, ''),
            'declared_size' => $size,
            'expires_at' => now()->addMinutes((int) config('mari.uploads.ticket_ttl_minutes', 720)),
        ]);

        return $token;
    }
}
