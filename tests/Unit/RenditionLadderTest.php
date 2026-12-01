<?php

namespace Tests\Unit;

use App\Media\RenditionLadder;
use PHPUnit\Framework\TestCase;

class RenditionLadderTest extends TestCase
{
    private function ladder(): RenditionLadder
    {
        return new RenditionLadder([
            ['height' => 240, 'video_kbps' => 400],
            ['height' => 360, 'video_kbps' => 800],
            ['height' => 480, 'video_kbps' => 1400],
            ['height' => 720, 'video_kbps' => 2800],
            ['height' => 1080, 'video_kbps' => 5000],
        ]);
    }

    public function test_full_hd_source_gets_the_whole_ladder(): void
    {
        $heights = array_column($this->ladder()->for(1080, 16 / 9), 'height');

        $this->assertSame([240, 360, 480, 720, 1080], $heights);
    }

    public function test_sd_tape_is_never_upscaled(): void
    {
        $rungs = $this->ladder()->for(576, 4 / 3);

        $this->assertSame([240, 360, 480], array_column($rungs, 'height'));
    }

    public function test_widths_follow_display_aspect_and_are_even(): void
    {
        $rungs = $this->ladder()->for(576, 4 / 3);

        $this->assertSame([320, 480, 640], array_column($rungs, 'width'));

        foreach ($this->ladder()->for(1080, 2.39) as $rung) {
            $this->assertSame(0, $rung['width'] % 2);
        }
    }

    public function test_tiny_source_gets_one_rendition_at_native_size(): void
    {
        $rungs = $this->ladder()->for(144, 4 / 3);

        $this->assertCount(1, $rungs);
        $this->assertSame(144, $rungs[0]['height']);
        $this->assertSame(192, $rungs[0]['width']);
        $this->assertGreaterThanOrEqual(150, $rungs[0]['video_kbps']);
    }

    public function test_odd_heights_are_rounded_to_even(): void
    {
        $rungs = $this->ladder()->for(181, 16 / 9);

        $this->assertSame(182, $rungs[0]['height']);
    }

    public function test_no_video_means_no_renditions(): void
    {
        $this->assertSame([], $this->ladder()->for(0, 16 / 9));
    }
}
