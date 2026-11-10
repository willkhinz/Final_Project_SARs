import * as Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { join } from "path";

const server = Fastify.fastify({
	logger: {
		level: process.env.NODE_ENV === "production" ? "warn" : "info",
		transport: {
			target: "pino-pretty"
		}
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
});
