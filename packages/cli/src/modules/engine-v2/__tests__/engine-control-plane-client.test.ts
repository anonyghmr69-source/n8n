import type {
	HttpRequestClient,
	HttpRequestClientOptions,
	OutboundHttp,
} from '@n8n/backend-network';
import type { EngineConfig } from '@n8n/config';
import type { StatusUpdate } from '@n8n/engine';
import { InvalidActionTokenError, verifyActionToken } from '@n8n/engine';
import { OperationalError } from 'n8n-workflow';
import { mock } from 'vitest-mock-extended';

import { EngineControlPlaneClient } from '../engine-control-plane-client';

const authSecret = 'a'.repeat(32);

const updates: StatusUpdate[] = [
	{
		type: 'execution:completed',
		executionId: 'exec-1',
		workflowId: 'wf-1',
		at: '2026-08-24T10:00:00.000Z',
	},
];

describe('EngineControlPlaneClient', () => {
	let http: HttpRequestClient;
	let clientOptions: HttpRequestClientOptions | undefined;
	let client: EngineControlPlaneClient;

	const respondWith = (statusCode: number) => {
		vi.mocked(http.request).mockResolvedValue({ statusCode, body: '', headers: {} });
	};

	/** Rebuilds the client so each test can vary the config. */
	const newClient = (engineConfig: Partial<EngineConfig> = {}) => {
		http = mock<HttpRequestClient>();
		const outboundHttp = mock<OutboundHttp>({
			requests: vi.fn((options?: HttpRequestClientOptions) => {
				clientOptions = options;
				return http;
			}),
		});

		return new EngineControlPlaneClient(
			mock<EngineConfig>({
				controlPlaneBaseUrl: '',
				authSecret,
				controlPlanePort: 3001,
				...engineConfig,
			}),
			outboundHttp,
		);
	};

	beforeEach(() => {
		client = newClient();
	});

	describe('sendStatusUpdates', () => {
		it('posts the batch to the control plane status endpoint', async () => {
			respondWith(204);

			await client.sendStatusUpdates(updates);

			expect(http.request).toHaveBeenCalledWith(
				expect.objectContaining({
					url: '/internal/status-callback',
					method: 'POST',
					body: { updates },
					json: true,
				}),
			);
		});

		it('does not follow redirects, so the callback token reaches only the configured host', async () => {
			respondWith(204);

			await client.sendStatusUpdates(updates);

			expect(http.request).toHaveBeenCalledWith(
				expect.objectContaining({ disableFollowRedirect: true }),
			);
		});

		it('dials the control plane server on the loopback, not n8n main', () => {
			expect(clientOptions?.baseURL).toBe('http://127.0.0.1:3001');
		});

		it('dials the configured base URL when the control plane answers elsewhere', () => {
			newClient({ controlPlaneBaseUrl: 'https://cp.internal:8443' });

			expect(clientOptions?.baseURL).toBe('https://cp.internal:8443');
		});

		it('opts out of SSRF protection for the n8n-controlled host', () => {
			expect(clientOptions?.ssrf).toBe('disabled');
		});

		it('caps how long a stalled control plane can hold a batch', () => {
			expect(clientOptions?.timeout).toBe(5_000);
		});

		it('mints a fresh token per request', () => {
			expect(typeof clientOptions?.headers).toBe('function');
		});

		it('sends a callback token scoped to status writes that the control plane accepts', () => {
			const headers = clientOptions?.headers;
			const resolved = typeof headers === 'function' ? headers() : headers;
			const authorization = resolved?.authorization ?? '';

			expect(authorization).toMatch(/^Bearer .+/);

			const token = authorization.replace('Bearer ', '');

			expect(() => verifyActionToken(authSecret, token, 'status:write')).not.toThrow();
			expect(() => verifyActionToken('b'.repeat(32), token, 'status:write')).toThrow(
				InvalidActionTokenError,
			);
		});

		it.each([302, 400, 401, 500])(
			'rejects a batch the control plane answered %s',
			async (statusCode) => {
				respondWith(statusCode);

				await expect(client.sendStatusUpdates(updates)).rejects.toThrow(OperationalError);
				await expect(client.sendStatusUpdates(updates)).rejects.toThrow(String(statusCode));
			},
		);

		it('resolves on a 204', async () => {
			respondWith(204);

			await expect(client.sendStatusUpdates(updates)).resolves.toBeUndefined();
		});
	});
});
