<?php

namespace Tests\Fakes;

use App\Media\Contracts\MediaProber;
use App\Media\ProbeResult;

class FakeProber implements MediaProber
{
    public array $probed = [];

    public function __construct(private readonly ProbeResult $result) {}

    /** A 720x576 interlaced 4:3 PAL tape transfer, 90 s, with audio. */
    public static function palTape(): self
    {
        return new self(ProbeResult::fromFfprobe([
            'format' => ['duration' => '90.0', 'format_name' => 'mov,mp4'],
            'streams' => [
                [
                    'codec_type' => 'video', 'codec_name' => 'mpeg2video', 'width' => 720, 'height' => 576,
                    'sample_aspect_ratio' => '16:15', 'display_aspect_ratio' => '4:3',
                    'avg_frame_rate' => '25/1', 'field_order' => 'tt',
                ],
                ['codec_type' => 'audio', 'codec_name' => 'pcm_s16le'],
            ],
        ]));
    }

    public function probe(string $input): ProbeResult
    {
        $this->probed[] = $input;

        return $this->result;
    }
}
