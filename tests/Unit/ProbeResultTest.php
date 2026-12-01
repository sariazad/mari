<?php

namespace Tests\Unit;

use App\Media\ProbeResult;
use PHPUnit\Framework\TestCase;

class ProbeResultTest extends TestCase
{
    public function test_pal_tape_transfer(): void
    {
        $probe = ProbeResult::fromFfprobe([
            'format' => ['duration' => '3600.52'],
            'streams' => [
                ['codec_type' => 'video', 'codec_name' => 'dvvideo', 'width' => 720, 'height' => 576,
                    'sample_aspect_ratio' => '16:15', 'display_aspect_ratio' => '4:3',
                    'avg_frame_rate' => '25/1', 'field_order' => 'bb'],
                ['codec_type' => 'audio', 'codec_name' => 'pcm_s16le'],
            ],
        ]);

        $this->assertTrue($probe->interlaced);
        $this->assertEqualsWithDelta(4 / 3, $probe->displayAspect, 0.0001);
        $this->assertSame(25.0, $probe->frameRate);
        $this->assertSame(3600.52, $probe->duration);
        $this->assertTrue($probe->hasAudio);
    }

    public function test_portrait_phone_video_is_rotated(): void
    {
        $probe = ProbeResult::fromFfprobe([
            'format' => ['duration' => '12'],
            'streams' => [
                ['codec_type' => 'video', 'codec_name' => 'h264', 'width' => 1920, 'height' => 1080,
                    'avg_frame_rate' => '30000/1001', 'side_data_list' => [['rotation' => -90]]],
            ],
        ]);

        $this->assertSame(1080, $probe->width);
        $this->assertSame(1920, $probe->height);
        $this->assertEqualsWithDelta(0.5625, $probe->displayAspect, 0.0001);
        $this->assertEqualsWithDelta(29.97, $probe->frameRate, 0.001);
        $this->assertFalse($probe->hasAudio);
        $this->assertFalse($probe->interlaced);
    }

    public function test_cover_art_is_not_treated_as_video(): void
    {
        $probe = ProbeResult::fromFfprobe([
            'format' => ['duration' => '200'],
            'streams' => [
                ['codec_type' => 'audio', 'codec_name' => 'mp3'],
                ['codec_type' => 'video', 'codec_name' => 'mjpeg', 'width' => 600, 'height' => 600, 'disposition' => ['attached_pic' => 1]],
            ],
        ]);

        $this->assertFalse($probe->hasVideo);
    }
}
