import { route } from '../../../lib/http.ts';
import { trends } from '../../../lib/trends.ts';

export const GET = route({}, ({ uid, url }) => trends(uid, null, url));
