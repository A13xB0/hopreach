// Makes map tiles away from the page: coverage lit by the hills, and heights
// for the 3D ground. map/tiles.js asks for them.
importScripts("wasm_exec.js", "wasm-bridge.js", "png.js", "terrain.js", "map/field.js", "map/scopes.js", "map/hills.js");

const stopped = new Set();
let colours, field = null;

async function make({ kind, z, x, y }) {
  if (kind === "heights") return self.HopHills.picture(z, x, y);
  if (!field) return new ImageData(1, 1);
  return self.HopField.paint(field, colours, self.HopHills.shade, z, x, y);
}

self.onmessage = async ({ data }) => {
  if (data.kind === "start") {
    self.HOPREACH_CONFIG = { demTileURLBase: data.dem };
    colours = data.colours;
  } else if (data.kind === "use") {
    const fields = data.coverage.map((c) => self.HopField.serverField(c, colours.full));
    field = fields.length === 1 ? fields[0] : self.HopScopes.together(fields);
  } else if (data.kind === "stop") {
    stopped.add(data.id);
  } else {
    const { id } = data;
    try {
      const picture = await make(data);
      if (stopped.has(id)) return;
      const bitmap = await createImageBitmap(picture);
      self.postMessage({ id, bitmap }, [bitmap]);
    } catch (err) {
      self.postMessage({ id, error: String(err.message || err), status: err.status });
    } finally {
      stopped.delete(id);
    }
  }
};
