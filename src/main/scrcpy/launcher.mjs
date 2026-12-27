import { spawn } from 'node:child_process';

export function launchScrcpy({ bin, serial, title, maxSize = 1280, displayId = null }) {
  const args = [
    '--serial', serial,
    '--window-title', title,
    '--max-size', String(maxSize),
    '--no-audio',
  ];
  if (displayId !== null && displayId !== undefined) {
    args.push('--display-id', String(displayId));
  }
  const child = spawn(bin, args, {
    stdio: 'inherit',
    windowsHide: false,
  });
  return { child, args };
}
