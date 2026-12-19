const RESPONSES = {
  '/requests': {
    items: [
      { id: 'R1', title: 'Check meter', status: 'open' },
      { id: 'R2', title: 'Close ticket', status: 'closed' },
    ],
    next: '/requests?page=2',
  },
  '/requests?page=2': {
    items: [
      { id: 'R1', title: 'Updated title', status: 'open' },
      { id: 'R3', title: 'Review pump, then log', status: 'open' },
    ],
    next: null,
  },
};

export async function fetchPage(requestPath, { failPage2 = false } = {}) {
  if (failPage2 && requestPath === '/requests?page=2') {
    return { status: 503, items: [], next: null };
  }

  const page = RESPONSES[requestPath];
  if (!page) {
    return { status: 404, items: [], next: null };
  }

  return {
    status: 200,
    items: page.items.map((record) => ({ ...record })),
    next: page.next,
  };
}
