import { focusManager, onlineManager, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createAppQueryClient } from './query-client';

let queryCount = 0;

function Probe() {
  const query = useQuery({
    queryKey: ['cloud-sync-probe'],
    queryFn: async () => queryCount += 1
  });
  return <div>{query.data === undefined ? 'loading' : `count:${query.data}`}</div>;
}

afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  queryCount = 0;
});

describe('application query client', () => {
  it('refetches fresh cloud data on window focus and reconnect', async () => {
    const queryClient = createAppQueryClient();
    render(
      <QueryClientProvider client={queryClient}>
        <Probe />
      </QueryClientProvider>
    );

    expect(await screen.findByText('count:1')).toBeInTheDocument();

    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await waitFor(() => expect(screen.getByText('count:2')).toBeInTheDocument());

    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
    await waitFor(() => expect(screen.getByText('count:3')).toBeInTheDocument());
  });
});
