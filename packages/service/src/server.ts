import { createApp } from "./app.js";
import { InMemoryUrlStore } from "./infra/store.js";

const port = Number(process.env.PORT ?? 3000);
const baseUrl = process.env.BASE_URL ?? `http://localhost:${port}`;

const app = createApp(new InMemoryUrlStore(), { baseUrl });

app.listen(port, () => {
  console.log(`url-shortener listening on ${baseUrl}`);
});
