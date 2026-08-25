import { DatabricksOAuth2Api } from '../DatabricksOAuth2Api.credentials';

describe('DatabricksOAuth2Api Credential', () => {
	const databricksOAuth2Api = new DatabricksOAuth2Api();
	const property = (name: string) => databricksOAuth2Api.properties.find((p) => p.name === name);

	it('should have correct credential metadata', () => {
		expect(databricksOAuth2Api.name).toBe('databricksOAuth2Api');
		expect(databricksOAuth2Api.extends).toEqual(['oAuth2Api']);
	});

	describe('grantType', () => {
		const field = property('grantType');

		it('should offer exactly client credentials and authorization code', () => {
			expect(field?.type).toBe('options');
			expect(field?.options?.map((o) => 'value' in o && o.value)).toEqual([
				'clientCredentials',
				'authorizationCode',
			]);
		});

		// Existing saved credentials have no stored grantType and rely on the default
		it('should default to clientCredentials for backward compatibility', () => {
			expect(field?.default).toBe('clientCredentials');
		});
	});

	describe('OAuth URLs', () => {
		// The strip handles hosts pasted with a trailing slash, which would
		// otherwise produce a double slash Databricks 404s on
		it('should build authUrl from the host with the trailing slash stripped', () => {
			const field = property('authUrl');
			expect(field?.type).toBe('hidden');
			expect(field?.default).toBe('={{$self["host"].replace(/\\/$/, "")}}/oidc/v1/authorize');
		});

		it('should build accessTokenUrl from the host with the trailing slash stripped', () => {
			const field = property('accessTokenUrl');
			expect(field?.type).toBe('hidden');
			expect(field?.default).toBe('={{$self["host"].replace(/\\/$/, "")}}/oidc/v1/token');
		});

		it('should strip the trailing slash from the credential test baseURL', () => {
			expect(databricksOAuth2Api.test.request.baseURL).toBe(
				'={{$credentials.host.replace(/\\/$/, "")}}',
			);
		});
	});

	describe('scope', () => {
		const field = property('scope');

		// offline_access makes Databricks issue a refresh token for the user grant;
		// clientCredentials must keep resolving to exactly 'all-apis'
		it('should stay hidden and add offline_access only for the authorization code grant', () => {
			expect(field?.type).toBe('hidden');
			expect(field?.default).toBe(
				'={{$self["grantType"] === "authorizationCode" ? "all-apis offline_access" : "all-apis"}}',
			);
		});
	});

	describe('usePkce', () => {
		const field = property('usePkce');

		// Core only consults usePkce for the authorizationCode grant, so a plain
		// hidden default is inert for service principals
		it('should be hidden and enabled by default', () => {
			expect(field?.type).toBe('hidden');
			expect(field?.default).toBe(true);
		});
	});

	describe('tokenExpiredStatusCode', () => {
		const field = property('tokenExpiredStatusCode');

		// The base `oAuth2Api` field is `doNotInherit`, so it must be re-declared
		// here or `credentials.tokenExpiredStatusCode` is always undefined and token
		// refresh stays hardcoded to 401.
		it('should be declared so it reaches the decrypted credential', () => {
			expect(field).toBeDefined();
		});

		it('should default to 403 since Databricks returns 403 for expired tokens', () => {
			expect(field?.default).toBe(403);
		});

		it('should be hidden from the credential form', () => {
			expect(field?.type).toBe('hidden');
		});
	});
});
