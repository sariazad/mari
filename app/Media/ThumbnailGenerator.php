<?php

namespace App\Media;

/**
 * Poster candidates and the seek-preview sprite sheet (+ WebVTT index).
 */
class ThumbnailGenerator
{
    public function __construct(private readonly ProcessRunner $runner) {}

    /**
     * Extracts one frame at $seconds (fast input seek).
     */
    public function frame(string $input, float $seconds, string $output, int $width): void
    {
        $this->runner->run([
            config('mari.transcode.ffmpeg'),
            '-hide_banner', '-nostdin', '-y', '-loglevel', 'error',
            '-ss', sprintf('%.3f', max(0, $seconds)),
            '-i', $input,
            '-frames:v', '1',
            '-vf', "scale={$width}:-2:flags=lanczos,setsar=1",
            '-q:v', '3',
            $output,
        ], timeout: 600);
    }

    /**
     * Builds a single sprite image and returns its layout.
     *
     * @return array{count: int, columns: int, rows: int}
     */
    public function sprite(string $input, float $duration, string $output, int $interval, int $columns, int $tileWidth, int $tileHeight): array
    {
        $count = max(1, (int) ceil($duration / $interval));
        $columns = min($columns, $count);
        $rows = (int) ceil($count / $columns);

        $this->runner->run([
            config('mari.transcode.ffmpeg'),
            '-hide_banner', '-nostdin', '-y', '-loglevel', 'error',
            '-i', $input,
            '-an', '-sn',
            '-vf', implode(',', [
                "fps=1/{$interval}",
                "scale={$tileWidth}:{$tileHeight}:force_original_aspect_ratio=decrease:flags=bilinear",
                "pad={$tileWidth}:{$tileHeight}:(ow-iw)/2:(oh-ih)/2:color=black",
                "tile={$columns}x{$rows}",
            ]),
            '-frames:v', '1',
            '-q:v', '5',
            $output,
        ], timeout: 3600);

        return ['count' => $count, 'columns' => $columns, 'rows' => $rows];
    }

    /**
     * WebVTT whose cues point into the sprite with #xywh fragments. The image
     * path is relative so it inherits the signed URL of the VTT itself.
     */
    public function spriteVtt(string $imageName, float $duration, int $interval, int $count, int $columns, int $tileWidth, int $tileHeight): string
    {
        $lines = ['WEBVTT', ''];

        for ($i = 0; $i < $count; $i++) {
            $start = $i * $interval;
            $end = min(($i + 1) * $interval, max($duration, $start + 0.001));
            $x = ($i % $columns) * $tileWidth;
            $y = intdiv($i, $columns) * $tileHeight;

            $lines[] = self::timestamp($start).' --> '.self::timestamp($end);
            $lines[] = "{$imageName}#xywh={$x},{$y},{$tileWidth},{$tileHeight}";
            $lines[] = '';
        }

        return implode("\n", $lines);
    }

    public static function timestamp(float $seconds): string
    {
        $ms = (int) round($seconds * 1000);

        return sprintf('%02d:%02d:%02d.%03d', intdiv($ms, 3_600_000), intdiv($ms % 3_600_000, 60_000), intdiv($ms % 60_000, 1000), $ms % 1000);
    }
}
