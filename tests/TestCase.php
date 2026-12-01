<?php

namespace Tests;

use App\Media\Contracts\ObjectStore;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Spatie\Permission\PermissionRegistrar;
use Tests\Fakes\FakeObjectStore;

abstract class TestCase extends BaseTestCase
{
    protected FakeObjectStore $store;

    protected function setUp(): void
    {
        parent::setUp();

        // Front-end assets are built in Docker; tests never need the manifest.
        $this->withoutVite();

        $this->store = new FakeObjectStore;
        $this->app->instance(ObjectStore::class, $this->store);

        config(['mari.transcode.scratch' => sys_get_temp_dir().'/mari-scratch-'.getmypid()]);

        $this->app->make(PermissionRegistrar::class)->forgetCachedPermissions();
    }

    protected function tearDown(): void
    {
        $this->store->destroy();

        parent::tearDown();
    }
}
