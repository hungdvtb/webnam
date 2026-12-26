import React, { useEffect, useMemo, useState } from 'react';
import { orderApi } from '../../services/api';

const dateFormat = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false });
const dateLabel = (value) => dateFormat.format(new Date(value));
const timeLabel = (value) => timeFormat.format(new Date(value));
const templateLabel = (value) => value === 'customer' ? 'In gửi khách' : 'In kho nhặt hàng';

const OrderPrintHistoryModal = ({ open, onClose, onReprint, onViewOrders }) => {
    const [batches, setBatches] = useState([]);
    const [selectedId, setSelectedId] = useState(null);
    const [search, setSearch] = useState('');
    const [loading, setLoading] = useState(false);
    const [printing, setPrinting] = useState(false);
    const [error, setError] = useState('');
    const [reloadKey, setReloadKey] = useState(0);

    useEffect(() => {
        if (!open) return undefined;
        let active = true;
        setLoading(true);
        setError('');
        orderApi.getPrintHistory().then((response) => {
            if (!active) return;
            const rows = response?.data?.data || [];
            setBatches(rows);
            setSelectedId((current) => rows.some((row) => row.id === current) ? current : (rows[0]?.id || null));
        }).catch((requestError) => {
            if (active) setError(requestError.response?.data?.message || 'Không tải được lịch sử in.');
        }).finally(() => {
            if (active) setLoading(false);
        });
        return () => { active = false; };
    }, [open, reloadKey]);

    useEffect(() => {
        if (!open) return undefined;
        const overflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const onKeyDown = (event) => {
            if (event.key === 'Escape' && !printing) onClose?.();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => {
            document.body.style.overflow = overflow;
            window.removeEventListener('keydown', onKeyDown);
        };
    }, [open, onClose, printing]);

    const visibleBatches = useMemo(() => {
        const query = search.trim().toLocaleLowerCase('vi-VN');
        if (!query) return batches;
        return batches.filter((batch) => (batch.orders || []).some((order) =>
            `${order.order_number || ''} ${order.customer_name || ''}`.toLocaleLowerCase('vi-VN').includes(query)
        ));
    }, [batches, search]);
    const selected = visibleBatches.find((batch) => batch.id === selectedId) || visibleBatches[0] || null;

    const handleReprint = async () => {
        if (!selected || printing) return;
        setPrinting(true);
        setError('');
        try {
            const response = await orderApi.getPrintHistoryBatch(selected.id);
            const batch = response?.data?.data;
            if (!batch?.orders?.length) throw new Error('Đợt in này không còn dữ liệu để in lại.');
            await onReprint?.(batch);
        } catch (requestError) {
            setError(requestError.response?.data?.message || requestError.message || 'Không thể in lại đợt này.');
        } finally {
            setPrinting(false);
        }
    };

    if (!open) return null;
    let previousDay = '';
    const today = dateLabel(new Date());
    const yesterday = dateLabel(new Date(Date.now() - 86400000));

    return <div className="fixed inset-0 z-[131] flex items-center justify-center p-3 sm:p-5">
        <div className="absolute inset-0 bg-primary/25 backdrop-blur-[2px]" onClick={() => { if (!printing) onClose?.(); }} />
        <div className="relative flex h-[min(88vh,720px)] w-full max-w-[1180px] flex-col overflow-hidden rounded-sm border border-primary/15 bg-white shadow-2xl">
            <header className="flex shrink-0 items-center justify-between gap-4 border-b border-primary/10 bg-primary/[0.03] px-5 py-4 sm:px-7">
                <div><div className="text-[11px] font-black uppercase tracking-[0.16em] text-primary/45">Quản lý đơn hàng</div><h3 className="mt-1 text-[23px] font-black text-primary">Lịch sử in đơn</h3><p className="mt-1 text-[12px] font-semibold text-primary/55">Tìm lại các đợt in trong 3 ngày gần nhất</p></div>
                <div className="flex items-center gap-3"><span className="hidden border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] font-black text-emerald-700 sm:block">Tự xóa sau 3 ngày</span><button type="button" onClick={onClose} disabled={printing} aria-label="Đóng lịch sử in" className="flex h-9 w-9 items-center justify-center border border-primary/15 text-primary/55 disabled:opacity-50"><span className="material-symbols-outlined text-[19px]">close</span></button></div>
            </header>
            <div className="flex min-h-0 flex-1 flex-col md:flex-row">
                <aside className="flex min-h-0 shrink-0 flex-col border-b border-primary/10 bg-primary/[0.015] md:w-[36%] md:border-b-0 md:border-r">
                    <div className="shrink-0 border-b border-primary/10 p-4"><div className="flex h-10 items-center gap-2 border border-primary/15 bg-white px-3"><span className="material-symbols-outlined text-[18px] text-primary/40">search</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm mã đơn trong lịch sử in..." className="min-w-0 flex-1 border-0 bg-transparent text-[13px] font-semibold text-primary outline-none placeholder:text-primary/40" /></div></div>
                    <div className="min-h-0 overflow-y-auto p-3">
                        {loading ? <p className="p-5 text-center text-[13px] text-primary/55">Đang tải lịch sử in...</p> : null}
                        {!loading && error && !batches.length ? <div className="p-5 text-center text-[13px] text-brick">{error}<button type="button" onClick={() => setReloadKey((value) => value + 1)} className="mt-3 block w-full font-bold underline">Thử lại</button></div> : null}
                        {!loading && !error && !batches.length ? <p className="p-5 text-center text-[13px] text-primary/55">Chưa có đợt in nào trong 3 ngày gần đây.</p> : null}
                        {!loading && batches.length > 0 && !visibleBatches.length ? <p className="p-5 text-center text-[13px] text-primary/55">Không tìm thấy mã đơn trong lịch sử in.</p> : null}
                        {visibleBatches.map((batch) => {
                            const day = dateLabel(batch.printed_at);
                            const showDay = previousDay !== day;
                            previousDay = day;
                            const heading = day === today ? `Hôm nay · ${day}` : day === yesterday ? `Hôm qua · ${day}` : day;
                            return <React.Fragment key={batch.id}>
                                {showDay ? <div className="px-2 pb-2 pt-3 text-[11px] font-black uppercase tracking-[0.1em] text-primary/45">{heading}</div> : null}
                                <button type="button" onClick={() => setSelectedId(batch.id)} className={`mb-2 flex w-full gap-3 border px-3 py-3 text-left ${selected?.id === batch.id ? 'border-primary/35 bg-primary/[0.06] shadow-[inset_3px_0_0_#1b365c]' : 'border-primary/10 bg-white hover:bg-primary/[0.03]'}`}><strong className="w-12 shrink-0 text-[15px]">{timeLabel(batch.printed_at)}</strong><span className="min-w-0 flex-1"><span className="flex items-center justify-between gap-2"><strong className="truncate text-[13px]">{templateLabel(batch.template)}</strong><small className="shrink-0 border border-primary/10 bg-primary/[0.06] px-1.5 py-1 text-[10px] font-black">{batch.order_count} đơn</small></span><span className="mt-1 block text-[11px] font-semibold text-primary/45">{day}</span></span></button>
                            </React.Fragment>;
                        })}
                    </div>
                </aside>
                <div className="flex min-h-0 flex-1 flex-col p-4 sm:p-6">
                    {selected ? <><div className="flex shrink-0 items-start justify-between gap-3"><div><div className="text-[11px] font-black uppercase tracking-[0.12em] text-primary/45">Chi tiết đợt in</div><h4 className="mt-1 text-[21px] font-black">{timeLabel(selected.printed_at)} · {dateLabel(selected.printed_at)}</h4><p className="mt-1 text-[12px] font-semibold text-primary/55">Mẫu in: {templateLabel(selected.template)}</p></div><span className="shrink-0 border border-primary/10 bg-primary/[0.04] px-2.5 py-2 text-[11px] font-black">Tổng cộng: {selected.order_count} đơn</span></div>
                        <div className="mb-2 mt-6 shrink-0 text-[13px] font-black">Các đơn trong đợt in này</div><div className="min-h-0 overflow-auto border border-primary/10"><table className="w-full border-collapse text-left text-[12px]"><thead className="sticky top-0 bg-primary/[0.04] text-[10px] font-black uppercase tracking-wider text-primary/50"><tr><th className="w-12 px-3 py-2">STT</th><th className="px-3 py-2">Mã đơn</th><th className="px-3 py-2">Khách hàng</th></tr></thead><tbody>{(selected.orders || []).map((order, index) => <tr key={`${order.id}-${index}`} className="border-t border-primary/10"><td className="px-3 py-3 text-primary/45">{String(index + 1).padStart(2, '0')}</td><td className="px-3 py-3 font-black text-primary">{order.order_number || `#${order.id}`}</td><td className="px-3 py-3 font-semibold text-primary/65">{order.customer_name || '—'}</td></tr>)}</tbody></table></div><p className="mt-3 shrink-0 text-[11px] font-semibold text-primary/50">Bản in được lưu tạm trong 3 ngày để in lại đúng nội dung của đợt này.</p></> : <div className="m-auto text-[13px] text-primary/50">Chọn một đợt in để xem chi tiết.</div>}
                </div>
            </div>
            <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-primary/10 px-4 py-3 sm:px-6"><span className="text-[11px] font-semibold text-primary/45">Lịch sử tự xóa sau 3 ngày.</span><div className="flex gap-2"><button type="button" disabled={!selected || printing} onClick={() => onViewOrders?.((selected.orders || []).map((order) => order.id))} className="h-10 border border-primary/20 px-3 text-[11px] font-black text-primary disabled:opacity-40">Xem {selected?.order_count || 0} đơn trên bảng</button><button type="button" disabled={!selected || printing} onClick={handleReprint} className="flex h-10 items-center gap-2 bg-primary px-4 text-[11px] font-black text-white disabled:opacity-50"><span className={`material-symbols-outlined text-[16px] ${printing ? 'animate-refresh-spin' : ''}`}>{printing ? 'progress_activity' : 'print'}</span>{printing ? 'Đang chuẩn bị' : `In lại ${selected?.order_count || 0} đơn`}</button></div></footer>
            {error && batches.length > 0 ? <div className="border-t border-brick/20 bg-brick/5 px-5 py-2 text-[12px] font-semibold text-brick">{error}</div> : null}
        </div>
    </div>;
};

export default OrderPrintHistoryModal;
