<?php

namespace App\Policies;

use App\Models\Asset;
use App\Models\User;

class AssetPolicy
{
    public function view(?User $user, Asset $asset): bool
    {
        return app(ItemPolicy::class)->view($user, $asset->item);
    }

    public function viewAny(User $user): bool
    {
        return $user->isStaff();
    }

    /** Assets are created only through the upload/ingest flow. */
    public function create(User $user): bool
    {
        return false;
    }

    public function upload(User $user): bool
    {
        return $user->isStaff();
    }

    public function update(User $user, Asset $asset): bool
    {
        return $user->isStaff();
    }

    public function retry(User $user, Asset $asset): bool
    {
        return $user->isStaff();
    }

    /** Originals are archival; deleting an asset is an admin decision. */
    public function delete(User $user, Asset $asset): bool
    {
        return $user->isAdmin() && ! $asset->state->isInFlight();
    }

    public function deleteAny(User $user): bool
    {
        return false;
    }
}
