import "dotenv/config";
import { createServer } from "./app.js";

const port = Number(process.env.PORT ?? 4000);
createServer().listen(port, () => console.log(`🚀 Sunucu çalışıyor: port ${port} (${process.env.CLIENT_URL})`));
