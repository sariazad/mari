<?php

namespace App\Media;

use InvalidArgumentException;

/**
 * The single place that builds object keys. Keys are derived from ULIDs and
 * whitelisted extensions only — never from filenames or user input.
 *
 *   originals  : {ulid}/source.{ext}
 *   uploads    : tus/{upload-id}          (tusd, transient)
 *                work/{ulid}/{height}.mp4  (intermediate renditions, transient)
 *   renditions : {ulid}/cmaf/…            (CMAF segments + HLS/DASH manifests)
 *                {ulid}/thumbs/…          (poster, candidates, sprite + VTT)
 */
final class StorageKeys
{
    public static function original(string $ulid, string $extension): string
    {
        self::assertUlid($ulid);

        return $ulid.'/source.'.self::extension($extension);
    }

    public static function workPrefix(string $ulid): string
    {
        self::assertUlid($ulid);

        return 'work/'.$ulid;
    }

    public static function intermediate(string $ulid, int $height): string
    {
        return self::workPrefix($ulid).'/'.$height.'.mp4';
    }

    public static function cmafPrefix(string $ulid): string
    {
        self::assertUlid($ulid);

        return $ulid.'/cmaf';
    }

    public static function thumbsPrefix(string $ulid): string
    {
        self::assertUlid($ulid);

        return $ulid.'/thumbs';
    }

    /** Normalizes an extension against the upload whitelist. */
    public static function extension(string $extension): string
    {
        $extension = strtolower(ltrim(trim($extension), '.'));

        if (! in_array($extension, config('mari.uploads.allowed_extensions'), true)) {
            throw new InvalidArgumentException("File type .{$extension} is not accepted.");
        }

        return $extension;
    }

    public static function extensionFromFilename(?string $filename): string
    {
        return self::extension(pathinfo((string) $filename, PATHINFO_EXTENSION));
    }

    public static function assertUlid(string $ulid): void
    {
        // Laravel's HasUlids stores ULIDs in lower case.
        if (! preg_match('/^[0-9a-hjkmnp-tv-z]{26}$/', $ulid)) {
            throw new InvalidArgumentException('Invalid asset identifier.');
        }
    }
}
