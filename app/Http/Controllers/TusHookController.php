<?php

namespace App\Http\Controllers;

use App\Actions\Uploads\HandleTusHook;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class TusHookController extends Controller
{
    public function __invoke(Request $request, HandleTusHook $hook): JsonResponse
    {
        $payload = $request->json()->all();

        return response()->json((object) $hook($payload));
    }
}
