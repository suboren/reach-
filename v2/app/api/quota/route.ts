import { rpc } from '../../../lib/db.ts';
import { credentialName } from '../../../lib/github.ts';
import { route } from '../../../lib/http.ts';

export const GET = route({}, async () => ({ credential: credentialName(), ...(await rpc<object>('rp_quota', { p_credential: credentialName() })) }));
