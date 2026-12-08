// Startup file for cPanel's Node.js app (Passenger). The releases folder is outside this folder: set AKROGON_RELEASES in the app's environment variables.
require('node:http').createServer(require('./server.cjs').handler(process.env.AKROGON_RELEASES)).listen(process.env.PORT || 3000)
