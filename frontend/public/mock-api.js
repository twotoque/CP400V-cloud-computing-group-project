(function () {
  "use strict";

  const UNITS = { temperature: "°C", humidity: "%", occupancy: "people" };

  const ROOMS = [
    "101 Lobby", "102 Reception", "103 Meeting A", "104 Meeting B", "105 Cafeteria", "106 Office East",
    "201 Office West", "202 Open Plan", "203 Lab", "204 Library", "205 Classroom 1", "206 Classroom 2",
    "301 Classroom 3", "302 Lecture Hall", "303 Staff Room", "304 Study Area",
  ];
  const SENSORS = [];
  ROOMS.forEach((room, i) => {
    const n = String(i + 1).padStart(2, "0");
    SENSORS.push({ sensor_id: `T-${n}`, room, type: "temperature" });
    SENSORS.push({ sensor_id: `H-${n}`, room, type: "humidity" });
    SENSORS.push({ sensor_id: `O-${n}`, room, type: "occupancy" });
  });
  SENSORS.push({ sensor_id: "T-17", room: "B01 Server Room", type: "temperature" });
  SENSORS.push({ sensor_id: "T-18", room: "B02 Storage", type: "temperature" });

  let thresholds = [
    { type: "temperature", unit: UNITS.temperature, min: 18, max: 26 },
    { type: "humidity", unit: UNITS.humidity, min: 30, max: 60 },
    { type: "occupancy", unit: UNITS.occupancy, min: 0, max: 40 },
  ];

  let user = null;

  function noise(seed, t) {
    const x = Math.sin(seed * 12.9898 + t * 78.233) * 43758.5453;
    return x - Math.floor(x) - 0.5;
  }
  function seedOf(id) { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 9973; return h; }

  function valueAt(sensor, tMs) {
    const s = seedOf(sensor.sensor_id);
    const minute = Math.floor(tMs / 60000);
    const hour = new Date(minute * 60000).getHours() + (minute % 60) / 60;
    const day = Math.sin(((hour - 9) / 24) * 2 * Math.PI);
    const work = hour >= 8 && hour <= 18 ? Math.sin(((hour - 8) / 10) * Math.PI) : 0;
    switch (sensor.type) {
      case "temperature": {
        const base = sensor.sensor_id === "T-17" ? 28.5 : 21 + (s % 5) * 0.3;
        return +(base + day * 1.6 + noise(s, minute) * 0.6).toFixed(1);
      }
      case "humidity":
        return +Math.min(100, Math.max(0, 45 + (s % 7) + (sensor.sensor_id === "H-05" ? 19 : 0) - day * 8 + noise(s, minute) * 3)).toFixed(1);
      case "occupancy": {
        const cap = sensor.room.includes("Lecture") ? 55 : sensor.room.includes("Classroom") ? 32 : 14;
        return Math.max(0, Math.round(cap * work + noise(s, minute) * 4));
      }
    }
  }

  function latestReading(sensor, now) {
    const offset = (seedOf(sensor.sensor_id) % 60) * 1000;
    const received = Math.floor((now - offset) / 60000) * 60000 + offset;
    const t = sensor.sensor_id === "T-18" ? received - 7 * 60000 : received;
    return {
      sensor_id: sensor.sensor_id, room: sensor.room, type: sensor.type,
      value: valueAt(sensor, t), unit: UNITS[sensor.type],
      recorded_at: new Date(t - 400).toISOString(),
      received_at: new Date(t).toISOString(),
    };
  }

  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  function err(status, message) { const e = new Error(message); e.status = status; return e; }
  function needAuth() { if (!user) throw err(401, "Not signed in"); }

  window.MockApi = {
    async login(username, password) {
      await delay(200);
      if (!username || !password) throw err(401, "Invalid username or password");
      user = { username, role: username.toLowerCase() === "admin" ? "admin" : "viewer" };
      sessionStorage.setItem("demoUser", JSON.stringify(user));
      return user;
    },
    async logout() { user = null; sessionStorage.removeItem("demoUser"); },
    async me() {
      const saved = sessionStorage.getItem("demoUser");
      if (saved) user = JSON.parse(saved);
      needAuth();
      return user;
    },
    async latest() {
      await delay(60); needAuth();
      const now = Date.now();
      return SENSORS.map((s) => latestReading(s, now));
    },
    async history(sensorId, hours) {
      await delay(120); needAuth();
      const sensor = SENSORS.find((s) => s.sensor_id === sensorId);
      if (!sensor) throw err(404, "Unknown sensor");
      const end = Date.now();
      const start = end - hours * 3600000;
      const totalMinutes = hours * 60;
      const bucket = Math.max(1, Math.ceil(totalMinutes / 720));
      const points = [];
      for (let m = Math.ceil(start / 60000); m * 60000 <= end; m += bucket) {
        let sum = 0;
        for (let k = 0; k < bucket; k++) sum += valueAt(sensor, (m + k) * 60000);
        const v = sum / bucket;
        points.push({ t: new Date(m * 60000).toISOString(), value: sensor.type === "occupancy" ? Math.round(v) : +v.toFixed(1) });
      }
      return { sensor_id: sensor.sensor_id, room: sensor.room, type: sensor.type, unit: UNITS[sensor.type], bucket_minutes: bucket, points };
    },
    async thresholds() { await delay(50); needAuth(); return thresholds.map((t) => ({ ...t })); },
    async saveThresholds(list) {
      await delay(150); needAuth();
      if (user.role !== "admin") throw err(403, "Admin role required");
      for (const t of list) if (!(t.min < t.max)) throw err(422, `${t.type}: min must be less than max`);
      thresholds = thresholds.map((old) => ({ ...old, ...list.find((t) => t.type === old.type) }));
      return thresholds.map((t) => ({ ...t }));
    },
  };
})();
