import { canonicalizeRequest } from '../../src/network/sign/canonicalize';

describe('canonicalizeRequest', () => {
  it('should generate stable canonical order', () => {
    const canonical = canonicalizeRequest({
      method: 'POST',
      path: '/api/order/create',
      headers: {
        token: 'abc',
        timestamp: '123',
      },
      params: {
        b: 2,
        a: 1,
      },
      data: {
        z: true,
        x: 'hello',
      },
      signHeaders: ['timestamp', 'token'],
      signParams: ['a', 'b'],
    });

    expect(canonical).toBe(
      'method=POST&path=/api/order/create&timestamp=123&token=abc&a=1&b=2&x=hello&z=true',
    );
  });

  it('should support blacklist policy for body fields', () => {
    const canonical = canonicalizeRequest({
      method: 'POST',
      path: '/api/order/create',
      headers: {
        token: 'abc',
      },
      data: {
        amount: 10,
        secretNote: 'hidden',
        traceId: 't-1',
      },
      bodyPolicy: {
        mode: 'blacklist',
        fields: ['secretNote'],
      },
    });

    expect(canonical).toBe(
      'method=POST&path=/api/order/create&token=abc&amount=10&traceId=t-1',
    );
  });

  it('should support explicit body whitelist fields', () => {
    const canonical = canonicalizeRequest({
      method: 'POST',
      path: '/api/order/create',
      headers: {
        token: 'abc',
      },
      data: {
        amount: 10,
        coupon: 'c-1',
        traceId: 't-1',
      },
      signBodyFields: ['amount', 'coupon'],
    });

    expect(canonical).toBe(
      'method=POST&path=/api/order/create&token=abc&amount=10&coupon=c-1',
    );
  });
});
