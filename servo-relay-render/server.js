const http = require("http");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 3000;
const REQUIRED_KEY = process.env.CONTROL_KEY || "";

// Pequeña respuesta HTTP para que Render vea que el servicio está vivo
const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Servo WebSocket Relay activo");
});

const wss = new WebSocketServer({ server });

// rooms: Map<roomName, Set<WebSocket>>
const rooms = new Map();
// lastAngles: Map<roomName, number[]>
const lastAngles = new Map();

function getRoomSet(roomName) {
  const name = (roomName || "brazo1").trim();
  if (!rooms.has(name)) {
    rooms.set(name, new Set());
  }
  return { name, set: rooms.get(name) };
}

function isAuthorized(key) {
  if (!REQUIRED_KEY) return true;
  return key === REQUIRED_KEY;
}

function clampAngle(val) {
  const n = Number(val);
  if (Number.isNaN(n)) return 90;
  return Math.max(0, Math.min(180, Math.round(n)));
}

wss.on("connection", (ws) => {
  ws.meta = { room: "brazo1", role: "unknown" };

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.type === "hello") {
      if (!isAuthorized(msg.key)) {
        ws.close(4001, "Clave invalida");
        return;
      }

      const { name, set } = getRoomSet(msg.room);
      // Si ya estaba en otra sala, lo saca primero
      if (ws.meta.room && rooms.has(ws.meta.room)) {
        rooms.get(ws.meta.room).delete(ws);
      }

      ws.meta.room = name;
      ws.meta.role = msg.role || "client";
      set.add(ws);

      // Si hay últimos ángulos guardados, envíalos al recién conectado
      if (lastAngles.has(name)) {
        ws.send(JSON.stringify({
          type: "angles",
          room: name,
          angles: lastAngles.get(name),
        }));
      }
      return;
    }

    if (msg.type === "angles") {
      if (!isAuthorized(msg.key)) return;
      if (!Array.isArray(msg.angles) || msg.angles.length < 3) return;

      const { name, set } = getRoomSet(msg.room || ws.meta.room);
      ws.meta.room = name;
      set.add(ws);

      const cleanAngles = [
        clampAngle(msg.angles[0]),
        clampAngle(msg.angles[1]),
        clampAngle(msg.angles[2]),
      ];
      lastAngles.set(name, cleanAngles);

      const payload = JSON.stringify({
        type: "angles",
        room: name,
        angles: cleanAngles,
      });

      // Reenvía a todos los demás clientes de la sala (ej. script de la laptop)
      for (const client of set) {
        if (client !== ws && client.readyState === client.OPEN) {
          client.send(payload);
        }
      }
    }
  });

  ws.on("close", () => {
    const r = ws.meta?.room;
    if (r && rooms.has(r)) {
      rooms.get(r).delete(ws);
    }
  });
});

server.listen(PORT, () => {
  console.log(`Servidor WebSocket escuchando en puerto ${PORT}`);
});
