<?php

namespace App\Media;

/**
 * Decides which renditions to produce for a source.
 *
 *  - never above the source height (no upscaling — SD tape transfers stay SD)
 *  - a source smaller than the lowest rung gets one rendition at its own size
 *  - widths follow the display aspect ratio (handles anamorphic 720x576 4:3)
 */
final class RenditionLadder
{
    /** @param list<array{height: int, video_kbps: int}> $rungs */
    public function __construct(private readonly array $rungs) {}

    public static function fromConfig(): self
    {
        return new self(config('mari.transcode.ladder'));
    }

    /**
     * @return list<array{height: int, width: int, video_kbps: int}>
     */
    public function for(int $sourceHeight, float $displayAspect): array
    {
        if ($sourceHeight <= 0) {
            return [];
        }

        $aspect = $displayAspect > 0 ? $displayAspect : 16 / 9;
        $rungs = $this->rungs;
        usort($rungs, fn ($a, $b) => $a['height'] <=> $b['height']);

        $selected = array_values(array_filter($rungs, fn ($r) => $r['height'] <= $sourceHeight));

        if ($selected === []) {
            $lowest = $rungs[0];
            $height = self::even($sourceHeight);
            $selected = [[
                'height' => $height,
                'video_kbps' => (int) max(150, round($lowest['video_kbps'] * $height / $lowest['height'])),
            ]];
        }

        return array_map(fn ($r) => [
            'height' => (int) $r['height'],
            'width' => self::even((int) round($r['height'] * $aspect)),
            'video_kbps' => (int) $r['video_kbps'],
        ], $selected);
    }

    private static function even(int $value): int
    {
        $value = max(2, $value);

        return $value % 2 === 0 ? $value : $value + 1;
    }
}
