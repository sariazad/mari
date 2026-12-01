<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Str;

class ShareLink extends Model
{
    protected $fillable = ['item_id', 'token_hash', 'label', 'expires_at', 'revoked_at', 'uses', 'created_by'];

    protected function casts(): array
    {
        return [
            'expires_at' => 'datetime',
            'revoked_at' => 'datetime',
            'uses' => 'integer',
        ];
    }

    /**
     * Creates a link and returns [model, plain token]. The plain token is
     * never stored.
     *
     * @return array{0: self, 1: string}
     */
    public static function issue(Item $item, \DateTimeInterface $expiresAt, ?User $by = null, ?string $label = null): array
    {
        $token = Str::random(40);

        $link = self::create([
            'item_id' => $item->getKey(),
            'token_hash' => hash('sha256', $token),
            'label' => $label,
            'expires_at' => $expiresAt,
            'created_by' => $by?->getKey(),
        ]);

        return [$link, $token];
    }

    public static function findValid(string $token): ?self
    {
        return self::query()
            ->where('token_hash', hash('sha256', $token))
            ->whereNull('revoked_at')
            ->where('expires_at', '>', now())
            ->first();
    }

    public function isValid(): bool
    {
        return $this->revoked_at === null && $this->expires_at->isFuture();
    }

    public function item(): BelongsTo
    {
        return $this->belongsTo(Item::class);
    }
}
