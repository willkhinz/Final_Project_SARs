import * as Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { join } from "path";

const server = Fastify.fastify({
  logger: {
    level: "warn"
  }
});

server.register(fastifyStatic, {
  prefix: "/",
  root: join(__dirname, "public")
});

server.get("/test_endpoint", (request, reply) => {
  reply.send("Request received headers: " + JSON.stringify(request.headers));
});

server.listen({
  host: "0.0.0.0",
  port: 8365
}, err => {
  if (err) {
    server.log.error(err);
    process.exit(1);
  }

  console.log("[init] server started 0.0.0.0:8365");
});
