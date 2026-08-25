import type { HttpRequestClient } from '@n8n/backend-network';
import { OutboundHttp } from '@n8n/backend-network';
import { EngineConfig } from '@n8n/config';
import { Service } from '@n8n/di';
import type { StatusUpdate } from '@n8n/engine';
import { mintActionToken } from '@n8n/engine';
import { OperationalError } from 'n8n-workflow';

/** The control plane server has its own port, so it needs no editor API prefix. */
const STATUS_PATH = '/internal/status-callback';

/** A stalled control plane must not hold the engine's status buffer open. */
const STATUS_REQUEST_TIMEOUT_MS = 5_000;

/**
 * Calls the control plane server on the engine's behalf.
 *
 * The reverse of `EngineDataPlaneClient`: the engine runs in this same process
 * when the `engine-v2` module is enabled, but it still reports status over
 * HTTP. Keeping both directions of the seam network-shaped is what lets the
 * engine move out of the process later without changing either side.
 */
@Service()
export class EngineControlPlaneClient {
	private readonly http: HttpRequestClient;

	constructor(
		private readonly engineConfig: EngineConfig,
		outboundHttp: OutboundHttp,
	) {
		this.http = outboundHttp.requests({
			// Fixed, n8n-controlled host.
			ssrf: 'disabled',
			// `controlPlaneHost` is a bind address, not a destination, so it is not
			// dialable. Default to loopback and let `N8N_ENGINE_CONTROL_PLANE_BASE_URL`
			// override when the control plane server answers somewhere else.
			baseURL:
				engineConfig.controlPlaneBaseUrl || `http://127.0.0.1:${engineConfig.controlPlanePort}`,
			// A factory, not a fixed value: every request gets a fresh short-lived
			// token, and `engineConfig.authSecret` is read at request time — after
			// the module generates it, which is after this constructor runs.
			headers: () => ({
				authorization: `Bearer ${mintActionToken(this.engineConfig.authSecret, 'status:write')}`,
			}),
			timeout: STATUS_REQUEST_TIMEOUT_MS,
		});
	}

	/**
	 * Backs the engine's `statusCallback`. Throws on a refused batch: the engine's
	 * publisher decides what a failed delivery costs, this seam only reports it.
	 */
	async sendStatusUpdates(updates: StatusUpdate[]): Promise<void> {
		const response = await this.http.request<unknown>({
			url: STATUS_PATH,
			method: 'POST',
			body: { updates },
			json: true,
			returnFullResponse: true,
			// Inspect the status here rather than catching a generic request error.
			ignoreHttpStatusErrors: true,
			// The callback token must reach the configured control plane and nowhere
			// else. Following a redirect would forward it to whatever host the
			// response names.
			disableFollowRedirect: true,
		});

		// 3xx included: redirects are not followed, so a redirecting target is a
		// misconfiguration, not a hop.
		if (response.statusCode >= 300) {
			throw new OperationalError(
				`Control plane refused a status batch with ${response.statusCode}`,
			);
		}
	}
}
