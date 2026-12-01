<?php

namespace App\Domain\Assets;

use App\Enums\AssetState;
use App\Events\AssetStateChanged;
use App\Exceptions\InvalidAssetTransition;
use App\Models\Asset;
use App\Models\AssetStateTransition;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Throwable;

/**
 * The only writer of assets.state.
 *
 *   uploaded → probing → transcoding → packaging → enriching → ready
 *        ↖──────────── failed (retry) ←── any in-flight state
 *
 * Every transition is validated against AssetState::transitions(), recorded in
 * asset_state_transitions, and announced with an AssetStateChanged event
 * (dispatched after the surrounding transaction commits).
 */
final class AssetStateMachine
{
    public function transition(Asset $asset, AssetState $to, ?string $reason = null): Asset
    {
        $fresh = DB::transaction(function () use ($asset, $to, $reason): Asset {
            /** @var Asset $locked */
            $locked = Asset::query()->whereKey($asset->getKey())->lockForUpdate()->firstOrFail();
            $from = $locked->state;

            if (! $from->canTransitionTo($to)) {
                throw InvalidAssetTransition::between($locked, $from, $to);
            }

            $attributes = ['state' => $to];

            if ($to === AssetState::Failed) {
                $attributes['failure_reason'] = Str::limit($reason ?: __('mari.pipeline.unknown_failure'), 4000);
            }

            if ($to === AssetState::Uploaded) {
                // Retry path: clear the failure, count the attempt.
                $attributes['failure_reason'] = null;
                $attributes['attempts'] = $locked->attempts + 1;
            }

            if ($to === AssetState::Ready) {
                $attributes['ready_at'] = now();
            }

            $locked->forceFill($attributes)->save();

            AssetStateTransition::create([
                'asset_id' => $locked->getKey(),
                'from_state' => $from,
                'to_state' => $to,
                'reason' => $reason ? Str::limit($reason, 4000) : null,
            ]);

            event(new AssetStateChanged($locked->getKey(), $from, $to, $reason));

            return $locked;
        });

        $asset->setRawAttributes($fresh->getAttributes(), true);

        return $asset;
    }

    /**
     * Moves an in-flight asset to "failed". Safe to call from job failure
     * handlers: an asset that is already failed only gets its reason updated,
     * and a ready asset is never downgraded.
     */
    public function fail(Asset $asset, string|Throwable $reason): Asset
    {
        $message = $reason instanceof Throwable
            ? class_basename($reason).': '.$reason->getMessage()
            : $reason;

        $asset->refresh();

        if ($asset->state === AssetState::Failed) {
            $asset->forceFill(['failure_reason' => Str::limit($message, 4000)])->save();

            return $asset;
        }

        if ($asset->state === AssetState::Ready) {
            Log::warning('Ignoring failure for a ready asset', ['asset' => $asset->getKey(), 'reason' => $message]);

            return $asset;
        }

        return $this->transition($asset, AssetState::Failed, $message);
    }

    /**
     * Advances only when the asset is currently in $expected. Used by jobs so
     * that a duplicate delivery of the same job is a harmless no-op.
     */
    public function advanceFrom(Asset $asset, AssetState $expected, AssetState $to, ?string $reason = null): bool
    {
        $asset->refresh();

        if ($asset->state !== $expected) {
            return false;
        }

        $this->transition($asset, $to, $reason);

        return true;
    }
}
