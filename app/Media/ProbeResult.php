<?php

namespace App\Media;

/**
 * Normalized view of ffprobe output.
 */
final class ProbeResult
{
    public function __construct(
        public readonly float $duration,
        public readonly int $width,
        public readonly int $height,
        public readonly float $displayAspect,
        public readonly float $frameRate,
        public readonly bool $interlaced,
        public readonly bool $hasVideo,
        public readonly bool $hasAudio,
        public readonly ?string $videoCodec,
        public readonly ?string $audioCodec,
        public readonly ?string $formatName,
        /** @var array<string, mixed> */
        public readonly array $raw,
    ) {}

    /** @param array<string, mixed> $json decoded `ffprobe -show_format -show_streams` */
    public static function fromFfprobe(array $json): self
    {
        $streams = $json['streams'] ?? [];
        $video = null;
        $audio = null;

        foreach ($streams as $stream) {
            $type = $stream['codec_type'] ?? null;
            $isCover = (int) ($stream['disposition']['attached_pic'] ?? 0) === 1;

            if ($type === 'video' && ! $isCover && $video === null) {
                $video = $stream;
            }
            if ($type === 'audio' && $audio === null) {
                $audio = $stream;
            }
        }

        $width = (int) ($video['width'] ?? 0);
        $height = (int) ($video['height'] ?? 0);

        // Phones store portrait video as landscape + a rotation flag.
        $rotation = abs((int) ($video['tags']['rotate'] ?? 0));
        foreach ($video['side_data_list'] ?? [] as $side) {
            if (isset($side['rotation'])) {
                $rotation = abs((int) $side['rotation']);
            }
        }
        if ($rotation === 90 || $rotation === 270) {
            [$width, $height] = [$height, $width];
        }

        $sar = self::ratio($video['sample_aspect_ratio'] ?? '1:1') ?: 1.0;
        $dar = $height > 0 ? ($width * $sar) / $height : 16 / 9;
        if ($rotation !== 90 && $rotation !== 270 && ($declared = self::ratio($video['display_aspect_ratio'] ?? ''))) {
            $dar = $declared;
        }

        $fps = self::ratio($video['avg_frame_rate'] ?? '') ?: self::ratio($video['r_frame_rate'] ?? '') ?: 25.0;
        if ($fps > 120) {
            $fps = 25.0;
        }

        $fieldOrder = strtolower((string) ($video['field_order'] ?? 'progressive'));
        $interlaced = in_array($fieldOrder, ['tt', 'bb', 'tb', 'bt'], true);

        $duration = (float) ($json['format']['duration'] ?? $video['duration'] ?? $audio['duration'] ?? 0);

        return new self(
            duration: round($duration, 3),
            width: $width,
            height: $height,
            displayAspect: round($dar, 5),
            frameRate: round($fps, 3),
            interlaced: $interlaced,
            hasVideo: $video !== null && $width > 0 && $height > 0,
            hasAudio: $audio !== null,
            videoCodec: $video['codec_name'] ?? null,
            audioCodec: $audio['codec_name'] ?? null,
            formatName: $json['format']['format_name'] ?? null,
            raw: $json,
        );
    }

    private static function ratio(string $value): ?float
    {
        if (! preg_match('#^(\d+(?:\.\d+)?)[:/](\d+(?:\.\d+)?)$#', trim($value), $m)) {
            return is_numeric($value) && (float) $value > 0 ? (float) $value : null;
        }

        $den = (float) $m[2];

        return $den > 0 && (float) $m[1] > 0 ? (float) $m[1] / $den : null;
    }
}
