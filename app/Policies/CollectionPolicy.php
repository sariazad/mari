<?php

namespace App\Policies;

use App\Models\Collection;
use App\Models\User;

class CollectionPolicy
{
    public function view(?User $user, Collection $collection): bool
    {
        return $collection->is_listed || ($user?->isStaff() ?? false);
    }

    public function viewAny(User $user): bool
    {
        return $user->isStaff();
    }

    /** The custom-field schema shapes every item in the collection: admins only. */
    public function create(User $user): bool
    {
        return $user->isAdmin();
    }

    public function update(User $user, Collection $collection): bool
    {
        return $user->isAdmin();
    }

    public function delete(User $user, Collection $collection): bool
    {
        return $user->isAdmin() && ! $collection->items()->exists();
    }

    public function deleteAny(User $user): bool
    {
        return false;
    }
}
