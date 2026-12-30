import northernIreland from './data/ni-postcodes.json' with { type: 'json' };
import { createService } from './service.mjs';

const handle = createService({ northernIreland });

export default {
  fetch(request) {
    return handle(request);
  },
};
