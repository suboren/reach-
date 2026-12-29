import { rpc } from '../../../lib/db.ts';
import { route } from '../../../lib/http.ts';

export const GET = route({}, async ({ uid }) => ({ events: await rpc('rp_activity', { p_owner: uid }) }));
