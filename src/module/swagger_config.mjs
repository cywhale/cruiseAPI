'use strict'
const apiConf = {
    //exposeRoute: true,
    hideUntagged: true,
    // File input belongs to the Swagger contract. Multipart is parsed by req.parts().
    transform ({ schema, url }) {
      if (!schema?.tags?.includes('UPLOAD')) return { schema, url }
      const body = {
        type: 'object', required: ['data'],
        properties: {
          data: { type: 'file' },
          mode: { type: 'string', enum: ['stop', 'append', 'overwrite'], default: 'stop' }
        }
      }
      return { schema: { ...schema, body }, url }
    },
    swagger: {
      info: {
        title: 'ODB Cruise API',
        description:
          '* This swagger-UI provides trials of ODB Cruise API.\n' +
          '* Directly using these APIs by HTTP GET method (shown as the block of Request URL) can be even much faster.\n' +
          '* Note that *this UI may get stuck if too much data being queryed.*',
        version: '0.4.1'
      },
      securityDefinitions: {
        Bearer: {
          type: 'apiKey', in: 'header', name: 'Authorization',
          description: 'Paste your csr_ token with or without the Bearer prefix. Never share generated curl examples.'
        }
      },
      // Swagger 2 inherits the document origin when host and schemes are omitted.
      consumes: ['application/json'],
      produces: ['application/json'],
    },
}

export const uiConf = {
    routePrefix: '/cruise',
    staticCSP: true,
    // Keep requests same-origin, including on the local HTTP listener.
    transformStaticCSP: header => header.replace('upgrade-insecure-requests;', "connect-src 'self';"),
    uiConfig: {
      validatorUrl: null,
      persistAuthorization: false,
      // Swagger UI serializes this function for the browser. Keep it self-contained.
      requestInterceptor: request => {
        const headers = request.headers
        const key = Object.keys(headers ?? {}).find(name => name.toLowerCase() === 'authorization')
        if (key && typeof headers[key] === 'string') {
          const token = headers[key].trim().replace(/^(?:Bearer\s*)+/i, '')
          if (/^csr_[a-zA-Z0-9_-]{43}$/.test(token)) headers[key] = 'Bearer ' + token
        }
        return request
      },
      docExpansion: 'list', //'full'
      deepLinking: false
    } //https://github.com/fastify/fastify-swagger/issues/191
}

export default apiConf

