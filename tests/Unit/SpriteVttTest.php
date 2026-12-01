<?php

namespace Tests\Unit;

use App\Media\ProcessRunner;
use App\Media\ThumbnailGenerator;
use PHPUnit\Framework\TestCase;

class SpriteVttTest extends TestCase
{
    public function test_cues_point_into_the_sprite_grid(): void
    {
        $vtt = (new ThumbnailGenerator(new ProcessRunner))->spriteVtt('sprite.jpg', 25.0, 10, 3, 2, 160, 90);

        $this->assertStringStartsWith("WEBVTT\n", $vtt);
        $this->assertStringContainsString("00:00:00.000 --> 00:00:10.000\nsprite.jpg#xywh=0,0,160,90", $vtt);
        $this->assertStringContainsString("00:00:10.000 --> 00:00:20.000\nsprite.jpg#xywh=160,0,160,90", $vtt);
        // Third tile wraps to the second row and ends at the real duration.
        $this->assertStringContainsString("00:00:20.000 --> 00:00:25.000\nsprite.jpg#xywh=0,90,160,90", $vtt);
    }

    public function test_timestamp_format(): void
    {
        $this->assertSame('01:02:03.456', ThumbnailGenerator::timestamp(3723.456));
    }
}
