import { createAvisar, subscribersHint } from './avisar.js';
import { LIST_CAP } from './constants.js';
import {
  formatActiveChange,
  formatAdjustment,
  formatHelp,
  formatLots,
  formatOrder,
  formatPending,
  formatPriceChange,
  formatSummary,
} from './format.js';

const HINT = 'Comando no reconocido. Usa /ayuda para ver los comandos.';

// run() resolves to the plain-text reply. Invalid input never reaches the DB.
export function createAdminCommands({ db, alerts = { mode: 'off' }, now = () => new Date() }) {
  const hint = (code) => subscribersHint({ db, alerts }, code);
  const adjust =
    (kind) =>
    async (args, { adminId, updateId }) => {
      const result = await db.adjustStock({ ...args, kind, adminId, updateId });
      const reply = formatAdjustment(args, result);
      const restocked = !result.error && !result.replayed && result.stock === args.delta;
      return restocked ? reply + (await hint(args.code)) : reply;
    };
  const setActive =
    (value) =>
    async (args, { adminId, updateId }) => {
      const result = await db.changeLot({ ...args, kind: 'active', value, adminId, updateId });
      const reply = formatActiveChange(args, result);
      const resumed = value === 1 && !result.error && result.changed && !result.replayed;
      return resumed ? reply + (await hint(args.code)) : reply;
    };
  const handlers = {
    ayuda: async () => formatHelp(),
    lotes: async () => formatLots(await db.lotOverview()),
    pendientes: async () => formatPending(await db.listPending(LIST_CAP), now()),
    pedido: async ({ ref }) => {
      const order = await db.getOrder(ref);
      return order ? formatOrder(order) : 'Pedido no encontrado';
    },
    avisar: createAvisar({ db, alerts }),
    agregar: adjust('add'),
    corregir: adjust('correct'),
    precio: async ({ code, price }, { adminId, updateId }) =>
      formatPriceChange(
        { code },
        await db.changeLot({ code, kind: 'price', value: price, adminId, updateId }),
      ),
    pausar: setActive(0),
    reanudar: setActive(1),
    resumen: async (args) => formatSummary(args, await db.orderSummary(args.days)),
  };
  return {
    async run(cmd, ctx = {}) {
      if (cmd.hint) return HINT;
      if (cmd.usage) return `Uso: ${cmd.usage}`;
      return handlers[cmd.name](cmd.args, ctx);
    },
  };
}
