<?php

namespace App\Access;

use App\Models\Item;
use App\Models\ShareLink;
use Illuminate\Contracts\Session\Session;

/**
 * Remembers, per browser session, which items were unlocked with a share
 * link. Every check re-validates the link, so revoking or expiring a link
 * takes effect immediately.
 */
class ShareGrants
{
    private const KEY = 'mari.share_grants';

    public function __construct(private readonly ?Session $session = null) {}

    public function grant(ShareLink $link): void
    {
        if (! $this->session) {
            return;
        }

        $grants = $this->session->get(self::KEY, []);
        $grants[$link->item_id] = $link->getKey();
        $this->session->put(self::KEY, $grants);
    }

    public function has(Item $item): bool
    {
        if (! $this->session) {
            return false;
        }

        $linkId = $this->session->get(self::KEY, [])[$item->getKey()] ?? null;

        if ($linkId === null) {
            return false;
        }

        $link = ShareLink::query()->find($linkId);

        return $link !== null && $link->item_id === $item->getKey() && $link->isValid();
    }
}
