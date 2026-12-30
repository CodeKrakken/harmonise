import northernIreland from './data/ni-postcodes.json' with { type: 'json' };
import { createService } from './service.mjs';

export default {
  fetch(request, env) {
    return createService({ northernIreland, hasuraEndpoint: env.HASURA_GRAPHQL_ENDPOINT })(request);
  },
};
