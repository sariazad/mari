<?php

namespace Tests\Feature;

use App\Enums\AccessLevel;
use App\Enums\WorkflowState;
use App\Models\CourseMembership;
use App\Models\Item;
use App\Models\ShareLink;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class AccessPolicyTest extends TestCase
{
    use RefreshDatabase;

    public function test_public_item_is_visible_to_guests(): void
    {
        $item = Item::factory()->published()->access(AccessLevel::Public)->create();

        $this->get(route('portal.item', $item))->assertOk()->assertSee($item->title_ar);
    }

    public function test_members_item_redirects_guests_to_login_and_admits_members(): void
    {
        $item = Item::factory()->published()->access(AccessLevel::Members)->create();

        $this->get(route('portal.item', $item))->assertRedirect(route('login'));

        $this->actingAs(User::factory()->create())
            ->get(route('portal.item', $item))
            ->assertOk();
    }

    public function test_drafts_scheduled_and_expired_items_are_hidden_from_non_staff(): void
    {
        $member = User::factory()->create();

        $draft = Item::factory()->access(AccessLevel::Public)->create(['workflow_state' => WorkflowState::Draft]);
        $scheduled = Item::factory()->access(AccessLevel::Public)->create([
            'workflow_state' => WorkflowState::Published,
            'published_at' => now()->addDay(),
        ]);
        $expired = Item::factory()->published()->access(AccessLevel::Public)->create(['expires_at' => now()->subMinute()]);

        foreach ([$draft, $scheduled, $expired] as $item) {
            $this->assertFalse($member->can('view', $item));
            $this->actingAs($member)->get(route('portal.item', $item))->assertForbidden();
        }
    }

    public function test_staff_can_preview_drafts(): void
    {
        $draft = Item::factory()->access(AccessLevel::People)->create();

        foreach ([User::factory()->admin()->create(), User::factory()->editor()->create(), User::factory()->archivist()->create()] as $staff) {
            $this->assertTrue($staff->can('view', $draft));
        }
    }

    public function test_people_level_admits_only_listed_users(): void
    {
        $item = Item::factory()->published()->access(AccessLevel::People)->create();
        $allowed = User::factory()->create();
        $other = User::factory()->create();
        $item->allowedUsers()->attach($allowed);

        $this->assertTrue($allowed->can('view', $item));
        $this->assertFalse($other->can('view', $item));
    }

    public function test_course_level_admits_only_enrolled_users(): void
    {
        $item = Item::factory()->published()->access(AccessLevel::Course)->create(['course_code' => 'CSC 111']);
        $student = User::factory()->create();
        $outsider = User::factory()->create();
        CourseMembership::create(['course_code' => 'CSC 111', 'user_id' => $student->id]);

        $this->assertTrue($student->can('view', $item));
        $this->assertFalse($outsider->can('view', $item));
    }

    public function test_share_link_unlocks_item_until_it_is_revoked(): void
    {
        $item = Item::factory()->published()->access(AccessLevel::Link)->create();
        [$link, $token] = ShareLink::issue($item, now()->addDay());

        $this->get(route('portal.item', $item))->assertRedirect(route('login'));

        $this->get(route('portal.share', $token))->assertRedirect(route('portal.item', $item));
        $this->get(route('portal.item', $item))->assertOk();
        $this->assertSame(1, $link->fresh()->uses);

        $link->forceFill(['revoked_at' => now()])->save();
        $this->get(route('portal.item', $item))->assertRedirect(route('login'));
    }

    public function test_expired_share_link_is_gone(): void
    {
        $item = Item::factory()->published()->access(AccessLevel::Link)->create();
        [, $token] = ShareLink::issue($item, now()->subMinute());

        $this->get(route('portal.share', $token))->assertStatus(410);
    }

    public function test_only_editors_and_admins_may_publish(): void
    {
        $item = Item::factory()->create();

        $this->assertTrue(User::factory()->editor()->create()->can('transitionTo', [$item, WorkflowState::Published]));
        $this->assertTrue(User::factory()->admin()->create()->can('transitionTo', [$item, WorkflowState::Published]));

        $archivist = User::factory()->archivist()->create();
        $this->assertTrue($archivist->can('transitionTo', [$item, WorkflowState::InReview]));
        $this->assertFalse($archivist->can('transitionTo', [$item, WorkflowState::Approved]));
        $this->assertFalse($archivist->can('transitionTo', [$item, WorkflowState::Published]));
    }

    public function test_back_office_is_staff_only(): void
    {
        $this->actingAs(User::factory()->create())->get('/admin')->assertForbidden();
        $this->actingAs(User::factory()->archivist()->create())->get('/admin')->assertOk();
    }

    public function test_listings_never_show_restricted_or_unpublished_items(): void
    {
        $public = Item::factory()->published()->access(AccessLevel::Public)->create(['title_ar' => 'مادة عامة']);
        Item::factory()->published()->access(AccessLevel::Members)->create(['title_ar' => 'مادة للمنسوبين']);
        Item::factory()->published()->access(AccessLevel::People)->create(['title_ar' => 'مادة خاصة']);
        Item::factory()->access(AccessLevel::Public)->create(['title_ar' => 'مسودة']);

        $this->get(route('portal.home'))
            ->assertOk()
            ->assertSee($public->title_ar)
            ->assertDontSee('مادة للمنسوبين')
            ->assertDontSee('مادة خاصة')
            ->assertDontSee('مسودة');

        $this->actingAs(User::factory()->create())
            ->get(route('portal.home'))
            ->assertSee('مادة للمنسوبين')
            ->assertDontSee('مادة خاصة');
    }
}
