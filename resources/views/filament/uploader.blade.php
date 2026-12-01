{{-- Resumable uploader (Uppy + tus). Files go straight to object storage;
     each file gets a one-time ticket from Laravel first. --}}
<div
    wire:ignore
    x-data="{
        uppy: null,
        init() {
            if (! window.mariUploader) {
                console.error('mariUploader bundle not loaded');
                return;
            }
            this.uppy = window.mariUploader(this.$refs.target, {
                endpoint: @js($endpoint),
                allowed: @js($allowed),
                requestTicket: (name, size) => $wire.createUploadTicket(name, size),
                onComplete: () => $wire.$refresh(),
            });
        },
        destroy() {
            this.uppy?.destroy();
        },
    }"
>
    <p class="mb-3 text-sm text-gray-600 dark:text-gray-400">
        {{ __('mari.upload.hint', ['max' => $maxHuman]) }}
    </p>
    <div x-ref="target"></div>
</div>
