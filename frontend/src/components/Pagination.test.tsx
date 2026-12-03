import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Pagination, pageWindow } from './Pagination';

describe('pageWindow', () => {
  it('shows every page when there are few', () => expect(pageWindow(1, 4)).toEqual([1, 2, 3, 4]));
  it('shows first, last and neighbours with gaps', () => {
    expect(pageWindow(1, 25)).toEqual([1, 2, 3, 'gap', 25]);
    expect(pageWindow(12, 25)).toEqual([1, 'gap', 10, 11, 12, 13, 14, 'gap', 25]);
    expect(pageWindow(25, 25)).toEqual([1, 'gap', 23, 24, 25]);
  });
  it('has no gap when the window touches the ends', () => expect(pageWindow(4, 25)).toEqual([1, 2, 3, 4, 5, 6, 'gap', 25]));
  it('handles a single page', () => expect(pageWindow(1, 1)).toEqual([1]));
});

describe('<Pagination>', () => {
  const setup = (props: Partial<Parameters<typeof Pagination>[0]> = {}) => {
    const onPageChange = vi.fn();
    const onPageSizeChange = vi.fn();
    render(
      <Pagination page={1} pageSize={20} total={500} totalPages={25} onPageChange={onPageChange} onPageSizeChange={onPageSizeChange} {...props} />,
    );
    return { onPageChange, onPageSizeChange };
  };

  it('shows the visible range', () => {
    setup({ page: 2 });
    expect(screen.getByText('Showing 21–40 of 500')).toBeInTheDocument();
  });

  it('shows the partial last page correctly', () => {
    setup({ page: 3, pageSize: 200, totalPages: 3 });
    expect(screen.getByText('Showing 401–500 of 500')).toBeInTheDocument();
  });

  it('disables Previous on the first page and Next on the last', () => {
    setup();
    expect(screen.getByLabelText('Previous page')).toBeDisabled();
    expect(screen.getByLabelText('Next page')).toBeEnabled();
  });

  it('disables Next on the last page', () => {
    setup({ page: 25 });
    expect(screen.getByLabelText('Next page')).toBeDisabled();
  });

  it('marks the current page and navigates', async () => {
    const { onPageChange } = setup({ page: 12 });
    expect(screen.getByLabelText('Page 12')).toHaveAttribute('aria-current', 'page');
    await userEvent.click(screen.getByLabelText('Next page'));
    await userEvent.click(screen.getByLabelText('Page 25'));
    expect(onPageChange.mock.calls).toEqual([[13], [25]]);
  });

  it('changes the page size', async () => {
    const { onPageSizeChange } = setup();
    await userEvent.selectOptions(screen.getByRole('combobox'), '50');
    expect(onPageSizeChange).toHaveBeenCalledWith(50);
  });

  it('handles zero results', () => {
    setup({ total: 0, totalPages: 1 });
    expect(screen.getByText('No results')).toBeInTheDocument();
    expect(screen.getByLabelText('Next page')).toBeDisabled();
  });
});
