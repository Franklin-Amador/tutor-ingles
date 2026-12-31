// Starts a long-running child the way the server does, then waits to be killed.
import { spawn } from 'node:child_process';
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
console.log(child.pid);
setInterval(() => {}, 1000);
