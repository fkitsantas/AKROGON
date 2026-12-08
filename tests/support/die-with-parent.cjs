// Loaded with -r into every process a test starts. When the process that started it is gone, however it died (SIGKILL included),
// this one kills itself, so a killed test run leaves no servers behind (issue 55). Test support only: never part of the release.
const parent = process.ppid
setInterval(() => { if (process.ppid !== parent) process.kill(process.pid, 'SIGKILL') }, 500).unref()
