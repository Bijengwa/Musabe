module.exports = {
  apps: [{
    name: 'musabe-api',
    script: './backend/src/server.js',
    cwd: __dirname,
    // One process: the background jobs (phone alerts, reminders, weekly tests) run inside the API, and more than one
    // process would run each job more than once. One process is enough for the three schools (docs/hosting-ionos.md).
    instances: 1,
    exec_mode: 'fork',
    autorestart: true,
    max_memory_restart: '1G',
    env: {
      NODE_ENV: 'production',
      PORT: 4310,
    },
  }],
};
