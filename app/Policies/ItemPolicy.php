<?php

namespace App\Policies;

use App\Access\ShareGrants;
use App\Enums\AccessLevel;
use App\Enums\WorkflowState;
use App\Models\CourseMembership;
use App\Models\Item;
use App\Models\User;

class ItemPolicy
{
    /**
     * Public viewing. Staff see everything (drafts included); everyone else
     * only sees live items their access level allows. A valid share link
     * unlocks a live item regardless of its level.
     */
    public function view(?User $user, Item $item): bool
    {
        if ($user?->isStaff()) {
            return true;
        }

        if (! $item->isLive()) {
            return false;
        }

        if (app(ShareGrants::class)->has($item)) {
            return true;
        }

        return match ($item->access_level) {
            AccessLevel::Public => true,
            AccessLevel::Members => $user !== null,
            AccessLevel::Course => $user !== null
                && $item->course_code !== null
                && CourseMembership::query()
                    ->where('course_code', $item->course_code)
                    ->where('user_id', $user->getKey())
                    ->exists(),
            AccessLevel::People => $user !== null
                && $item->allowedUsers()->whereKey($user->getKey())->exists(),
            AccessLevel::Link => false,
        };
    }

    public function viewAny(User $user): bool
    {
        return $user->isStaff();
    }

    public function create(User $user): bool
    {
        return $user->isStaff();
    }

    public function update(User $user, Item $item): bool
    {
        return $user->isStaff();
    }

    /** Moving to approved/published is an editorial decision. */
    public function publish(User $user, ?Item $item = null): bool
    {
        return $user->hasAnyRole([User::ROLE_ADMIN, User::ROLE_EDITOR]);
    }

    public function transitionTo(User $user, Item $item, WorkflowState $to): bool
    {
        if (in_array($to, [WorkflowState::Approved, WorkflowState::Published], true)) {
            return $this->publish($user, $item);
        }

        return $this->update($user, $item);
    }

    public function share(User $user, Item $item): bool
    {
        return $user->hasAnyRole([User::ROLE_ADMIN, User::ROLE_EDITOR]);
    }

    public function delete(User $user, Item $item): bool
    {
        return $user->hasAnyRole([User::ROLE_ADMIN, User::ROLE_EDITOR]);
    }

    public function deleteAny(User $user): bool
    {
        return $user->hasAnyRole([User::ROLE_ADMIN, User::ROLE_EDITOR]);
    }
}
