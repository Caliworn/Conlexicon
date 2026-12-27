const cache = require("node:module").enableCompileCache(); require("./lib/server.mts").start(cache, process.env);
