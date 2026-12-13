<!-- Animated brand lockup: the Jukpo fountain pen nib draws a gold ink line, then settles into its tile. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Nib from "./Nib.svelte";

  let { subtitle = "Self-hosted notes", action }: { subtitle?: string; action?: Snippet } = $props();
  let runId = $state(0);

  function replay(): void {
    runId += 1;
  }
</script>

<header class="brand-header">
  <div class="brand-stage">
    <button type="button" class="brand-tile-btn" aria-label="Replay Jukpo nib animation" onclick={replay}>
      <span class="brand-tile-frame"></span>
    </button>

    <div class="brand-text">
      <span class="brand-name">JUKPO</span>
      <span class="brand-sub">{subtitle}</span>
    </div>

    {#if action !== undefined}
      <div class="brand-action">
        {@render action()}
      </div>
    {/if}

    <!-- Shared coordinate space so the ink line spawns from the exact pixel of the nib tip. -->
    {#key runId}
      <svg class="nib-canvas" viewBox="0 0 400 54" preserveAspectRatio="xMinYMid slice" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id={`ink-grad-${runId}`} x1="0" y1="0" x2="400" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="var(--nib-gold)" stop-opacity="0.95" />
            <stop offset="72%" stop-color="var(--nib-gold)" stop-opacity="0.7" />
            <stop offset="100%" stop-color="var(--nib-gold)" stop-opacity="0.12" />
          </linearGradient>
        </defs>

        <path
          class="ink-line"
          d="M 20 50 L 398 50"
          pathLength="1"
          stroke={`url(#ink-grad-${runId})`}
          stroke-width="1.6"
          stroke-linecap="round"
        />

        <!-- Fountain pen nib: tip in local coords is (0, 42); offset (0, -42) puts tip at local (0, 0) -->
        <g class="nib-mover">
          <g class="nib-pose">
            <g transform="scale(0.24) translate(0, -42)">
              <Nib strokeWidth={6.4} holeRadius={7.5} slitWidth={6} />
            </g>
          </g>
        </g>
      </svg>
    {/key}
  </div>
</header>

<style>
  .brand-header {
    margin-bottom: 18px;
  }

  .brand-stage {
    position: relative;
    height: 54px;
    display: flex;
    align-items: flex-start;
    gap: 12px;
  }

  .brand-tile-btn {
    position: relative;
    z-index: 2;
    width: 40px;
    height: 40px;
    padding: 0;
    background: transparent;
    border-radius: 10px;
    flex-shrink: 0;
  }

  .brand-tile-frame {
    display: block;
    width: 40px;
    height: 40px;
    border-radius: 10px;
    background: var(--bg);
    border: 1px solid var(--bg-4);
    transition: border-color 140ms ease;
  }

  .brand-tile-btn:hover .brand-tile-frame {
    border-color: var(--nib-gold);
  }

  @media (max-width: 520px) {
    .brand-tile-frame {
      background: var(--bg-2);
    }
  }

  .brand-text {
    position: relative;
    z-index: 1;
    height: 40px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    line-height: 1.25;
    animation: text-reveal 480ms cubic-bezier(0.22, 1, 0.36, 1) 760ms both;
  }

  .brand-action {
    position: relative;
    z-index: 4;
    margin-left: auto;
    height: 40px;
    display: flex;
    align-items: center;
  }

  .nib-canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 54px;
    overflow: hidden;
    pointer-events: none;
    z-index: 3;
  }

  .ink-line {
    stroke-dasharray: 1;
    stroke-dashoffset: 1;
    animation:
      draw-ink 820ms cubic-bezier(0.32, 0, 0.24, 1) 140ms forwards,
      settle-ink 420ms ease 1000ms forwards;
  }

  .nib-mover {
    transform: translate(15px, 29px);
    animation: nib-path 1360ms cubic-bezier(0.32, 0, 0.24, 1) 140ms both;
  }

  .nib-pose {
    transform: rotate(32deg);
    animation: nib-tilt 1360ms cubic-bezier(0.32, 0, 0.24, 1) 140ms both;
  }

  @keyframes draw-ink {
    from {
      stroke-dashoffset: 1;
    }
    to {
      stroke-dashoffset: 0;
    }
  }

  @keyframes settle-ink {
    from {
      opacity: 1;
    }
    to {
      opacity: 0.65;
    }
  }

  @keyframes nib-path {
    0% {
      transform: translate(20px, 50px);
    }
    60.3% {
      transform: translate(398px, 50px);
    }
    70% {
      transform: translate(392px, 34px);
    }
    100% {
      transform: translate(15px, 29px);
    }
  }

  @keyframes nib-tilt {
    0% {
      transform: rotate(36deg);
    }
    60.3% {
      transform: rotate(34deg);
    }
    74% {
      transform: rotate(22deg);
    }
    100% {
      transform: rotate(32deg);
    }
  }

  @keyframes text-reveal {
    from {
      opacity: 0;
      transform: translateY(3px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .brand-tile-btn {
      pointer-events: none;
    }

    .ink-line {
      animation: none;
      stroke-dashoffset: 0;
      opacity: 0.65;
    }

    .nib-mover {
      animation: none;
      transform: translate(15px, 29px);
    }

    .nib-pose {
      animation: none;
      transform: rotate(32deg);
    }

    .brand-text {
      animation: none;
      opacity: 1;
    }
  }
</style>
