<?php

namespace App\Http\Controllers;

use App\Access\ShareGrants;
use App\Models\ShareLink;
use Illuminate\Http\RedirectResponse;

class ShareLinkController extends Controller
{
    public function __invoke(string $token, ShareGrants $grants): RedirectResponse
    {
        $link = ShareLink::findValid($token);

        abort_if($link === null, 410, __('mari.share.expired'));

        $grants->grant($link);
        $link->increment('uses');

        return redirect()->route('portal.item', $link->item_id);
    }
}
