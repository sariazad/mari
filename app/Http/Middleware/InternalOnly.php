<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Accepts only requests that came through Nginx's internal-only server block
 * (port 8081, not published), which injects X-Mari-Internal.
 */
class InternalOnly
{
    public function handle(Request $request, Closure $next): Response
    {
        $expected = (string) config('services.mari_internal.token');
        $given = (string) $request->server('HTTP_X_MARI_INTERNAL', '');

        if ($expected === '' || ! hash_equals($expected, $given)) {
            abort(404);
        }

        return $next($request);
    }
}
