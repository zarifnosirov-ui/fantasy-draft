import crypto from "node:crypto";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const secret = process.argv[2];
const role = process.argv[3] ?? "service_role";
const sub = process.argv[4];
const head = b64({ alg: "HS256", typ: "JWT" });
const body = b64({ role, iss: "test", exp: Math.floor(Date.now() / 1000) + 86400, ...(sub ? { sub, aud: "authenticated" } : {}) });
const sig = crypto.createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url");
console.log(`${head}.${body}.${sig}`);
