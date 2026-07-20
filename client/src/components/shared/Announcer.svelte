<script lang="ts" module>
  let message = $state('');
  let timer: ReturnType<typeof setTimeout> | undefined;

  export function announce(text: string): void {
    message = text;
    clearTimeout(timer);
    timer = setTimeout(() => (message = ''), 4000);
  }
</script>

<div class="announcer" aria-live="polite" role="status">{message}</div>

<style>
  .announcer {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
