<?php

namespace Tests\Unit;

use App\Media\MediaUrlSigner;
use App\Models\Asset;
use InvalidArgumentException;
use Tests\TestCase;

class MediaUrlSignerTest extends TestCase
{
    private function asset(): Asset
    {
        $asset = new Asset;
        $asset->id = '01jdz3m8x1k9q2w5e7r0t4y6v8';

        return $asset;
    }

    public function test_url_matches_the_nginx_secure_link_contract(): void
    {
        $url = app(MediaUrlSigner::class)->url($this->asset(), 'cmaf/master.m3u8');

        $this->assertMatchesRegularExpression(
            '#^/media/([A-Za-z0-9_-]{22})/(\d{10})/01jdz3m8x1k9q2w5e7r0t4y6v8/cmaf/master\.m3u8$#',
            $url,
        );

        preg_match('#^/media/([^/]+)/(\d+)/#', $url, $m);
        // Same formula as: secure_link_md5 "$mexp$mulid ${MARI_MEDIA_SECRET}"
        $expected = rtrim(strtr(base64_encode(md5($m[2].'01jdz3m8x1k9q2w5e7r0t4y6v8 test-media-secret', true)), '+/', '-_'), '=');

        $this->assertSame($expected, $m[1]);
        $this->assertGreaterThan(time(), (int) $m[2]);
    }

    public function test_path_traversal_is_rejected(): void
    {
        $this->expectException(InvalidArgumentException::class);

        app(MediaUrlSigner::class)->url($this->asset(), '../other/cmaf/master.m3u8');
    }

    public function test_token_is_bound_to_the_asset(): void
    {
        $a = MediaUrlSigner::token(1900000000, '01jdz3m8x1k9q2w5e7r0t4y6v8', 's');
        $b = MediaUrlSigner::token(1900000000, '01jdz3m8x1k9q2w5e7r0t4y6v9', 's');

        $this->assertNotSame($a, $b);
    }
}
