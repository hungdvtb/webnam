import React, { useState, useEffect, useCallback } from 'react';
import { financeApi } from '../../services/api';

const formatCurrency = (val) => {
    return Math.round(Number(val) || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".") + 'đ';
};

const getCurrentDateTime = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const formatDateString = (dateStr) => {
    if (!dateStr) return '';
    try {
        const parts = dateStr.split(' ');
        const dParts = parts[0].split('-');
        if (dParts.length === 3) {
            let res = `${dParts[2]}/${dParts[1]}/${dParts[0]}`;
            if (parts[1]) {
                const tParts = parts[1].split(':');
                res += ` ${tParts[0]}:${tParts[1]}`;
            }
            return res;
        }
        return dateStr;
    } catch {
        return dateStr;
    }
};

const GOODS_DEBT_TYPE = 'goods_debt';
const DEPOSIT_OPENING_TYPE = 'deposit_opening';
const DEPOSIT_PAID_TYPE = 'deposit_paid';
const DEPOSIT_REFUND_TYPE = 'deposit_refund';
const NEW_GOODS_DEBT_SUBJECT_VALUE = '__new_goods_debt_subject__';

const isGoodsDebtTransaction = (tx) => {
    return tx.is_goods_debt || tx.entry_type === 'goods_received'
        || (!tx.entry_type && tx.type === 'borrow' && !tx.fin_transaction_id && !tx.fin_account_id);
};

const createEmptyQuickForm = () => ({ id: null, action: 'deposit', entry_type: null, transaction_date: getCurrentDateTime(), amount: '', note: '', fin_account_id: '' });

const createEmptyTransactionForm = () => ({
    id: null,
    transaction_date: getCurrentDateTime(),
    type: 'borrow',
    amount: '',
    note: '',
    fin_account_id: '',
    debt_subject_id: '',
    new_subject_name: ''
});

const toDateTimeInputValue = (dateStr) => {
    if (!dateStr) return getCurrentDateTime();

    return dateStr.replace(' ', 'T').slice(0, 16);
};

const toApiDateTimeValue = (dateStr) => {
    const normalized = (dateStr || getCurrentDateTime()).replace('T', ' ');

    return normalized.length === 16 ? `${normalized}:00` : normalized;
};

export default function DebtManagement() {
    const [loading, setLoading] = useState(true);
    const [subjects, setSubjects] = useState([]);
    const [summary, setSummary] = useState({ total_debt: 0, total_deposit: 0, total_monthly_interest: 0 });
    const [activeSubjectId, setActiveSubjectId] = useState(null);
    const [transactions, setTransactions] = useState([]);
    const [fundAccounts, setFundAccounts] = useState([]);

    // Subjects Modal
    const [subjectModalOpen, setSubjectModalOpen] = useState(false);
    const [editingSubject, setEditingSubject] = useState({ id: null, name: '', interest_rate_percent: 0, initial_debt: 0 });

    // Stats Modal
    const [statsModalOpen, setStatsModalOpen] = useState(false);

    // Quick Transaction Input
    const [newTx, setNewTx] = useState(createEmptyTransactionForm);
    const [quickForm, setQuickForm] = useState(createEmptyQuickForm);
    const [advancedOpen, setAdvancedOpen] = useState(false);
    const [saving, setSaving] = useState(false);

    const loadSubjects = useCallback(async () => {
        try {
            const res = await financeApi.getDebtSubjects();
            if (res.data.status === 'success') {
                setSubjects(res.data.data);
                setSummary(res.data.summary);
                if (!activeSubjectId && res.data.data.length > 0) {
                    setActiveSubjectId(res.data.data[0].id);
                }
            }
        } catch (error) {
            console.error('Lỗi tải danh sách chủ nợ', error);
        }
    }, [activeSubjectId]);

    const loadTransactions = useCallback(async () => {
        if (!activeSubjectId) return;
        setLoading(true);
        setTransactions([]);
        try {
            const res = await financeApi.getDebtTransactions(activeSubjectId);
            if (res.data.status === 'success') {
                setTransactions(res.data.data);
            }
        } catch (error) {
            console.error('Lỗi tải lịch sử giao dịch nợ', error);
        } finally {
            setLoading(false);
        }
    }, [activeSubjectId]);

    const loadFundAccounts = async () => {
        try {
            const res = await financeApi.getFundAccounts();
            if (res.data.status === 'success') {
                setFundAccounts(res.data.data);
            }
        } catch (error) {
            console.error('Lỗi tải tài khoản quỹ', error);
        }
    };

    useEffect(() => {
        loadSubjects();
        loadFundAccounts();
    }, [loadSubjects]);

    useEffect(() => {
        loadTransactions();
    }, [loadTransactions]);

    useEffect(() => {
        setQuickForm(createEmptyQuickForm());
        setNewTx(createEmptyTransactionForm());
        setAdvancedOpen(false);
    }, [activeSubjectId]);

    const handleSaveSubject = async () => {
        if (!editingSubject.name) return alert('Vui lòng nhập tên chủ nợ');
        try {
            await financeApi.saveDebtSubject(editingSubject);
            setSubjectModalOpen(false);
            setEditingSubject({ id: null, name: '', interest_rate_percent: 0, initial_debt: 0 });
            loadSubjects();
        } catch {
            alert('Lỗi khi lưu thông tin chủ nợ');
        }
    };

    const handleDeleteSubject = async (id) => {
        if (!window.confirm('Xóa chủ nợ này sẽ xóa toàn bộ lịch sử vay trả liên quan. Tiếp tục?')) return;
        try {
            await financeApi.deleteDebtSubject(id);
            if (activeSubjectId === id) setActiveSubjectId(null);
            loadSubjects();
        } catch {
            alert('Lỗi khi xóa chủ nợ');
        }
    };

    const resetTransactionForm = () => {
        setNewTx(createEmptyTransactionForm());
    };

    const handleEditTransaction = (tx) => {
        if (isGoodsDebtTransaction(tx) || [DEPOSIT_OPENING_TYPE, DEPOSIT_PAID_TYPE].includes(tx.entry_type)) {
            setAdvancedOpen(false);
            setQuickForm({
                id: tx.id,
                action: isGoodsDebtTransaction(tx) ? 'goods' : 'deposit',
                entry_type: isGoodsDebtTransaction(tx) ? 'goods_received' : tx.entry_type,
                transaction_date: toDateTimeInputValue(tx.transaction_date),
                amount: Math.round(Number(tx.amount) || 0).toString(),
                note: tx.note || '',
                fin_account_id: tx.fin_account_id ? String(tx.fin_account_id) : '',
            });
            document.getElementById('workshop-entry-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }

        setAdvancedOpen(true);
        requestAnimationFrame(() => document.getElementById('advanced-transaction-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        const isGoodsDebt = isGoodsDebtTransaction(tx);
        const formType = isGoodsDebt ? GOODS_DEBT_TYPE : (tx.entry_type || tx.type);

        setNewTx({
            id: tx.id,
            transaction_date: toDateTimeInputValue(tx.transaction_date),
            type: formType,
            amount: Math.round(Number(tx.amount) || 0).toString(),
            note: tx.note || '',
            fin_account_id: (isGoodsDebt || formType === DEPOSIT_OPENING_TYPE) ? '' : (tx.fin_account_id || ''),
            debt_subject_id: isGoodsDebt ? String(tx.debt_subject_id || activeSubjectId || '') : '',
            new_subject_name: ''
        });
    };

    const handleSaveTransaction = async () => {
        if (!newTx.amount || Number(newTx.amount) <= 0) return alert('Vui lòng nhập số tiền lớn hơn 0');
        const isGoodsDebt = newTx.type === GOODS_DEBT_TYPE;
        const isCashless = isGoodsDebt || newTx.type === DEPOSIT_OPENING_TYPE;
        const isCreatingGoodsDebtSubject = isGoodsDebt && newTx.debt_subject_id === NEW_GOODS_DEBT_SUBJECT_VALUE;
        let targetSubjectId = activeSubjectId;

        if (isGoodsDebt) {
            if (!newTx.debt_subject_id) return alert('Vui lòng chọn xưởng/chủ nợ cho khoản nợ tiền hàng');

            if (isCreatingGoodsDebtSubject) {
                if (!newTx.new_subject_name.trim()) return alert('Vui lòng nhập tên xưởng/chủ nợ mới');
            } else {
                targetSubjectId = Number(newTx.debt_subject_id);
            }
        }

        if (!isCreatingGoodsDebtSubject && !targetSubjectId) return alert('Vui lòng chọn chủ nợ trước khi lưu giao dịch');
        if (!isCashless && !newTx.fin_account_id) return alert('Vui lòng chọn tài khoản (Tiền mặt/Ngân hàng) để đồng bộ dòng tiền');
        setSaving(true);
        try {
            if (isCreatingGoodsDebtSubject) {
                const subjectRes = await financeApi.saveDebtSubject({
                    name: newTx.new_subject_name.trim(),
                    interest_rate_percent: 0,
                    initial_debt: 0
                });

                targetSubjectId = subjectRes.data.data.id;
            }

            const entryType = isGoodsDebt ? 'goods_received'
                : [DEPOSIT_OPENING_TYPE, DEPOSIT_PAID_TYPE, DEPOSIT_REFUND_TYPE].includes(newTx.type) ? newTx.type : null;
            const payload = {
                id: newTx.id,
                amount: newTx.amount,
                note: newTx.note,
                type: (isGoodsDebt || newTx.type === DEPOSIT_REFUND_TYPE) ? 'borrow'
                    : [DEPOSIT_OPENING_TYPE, DEPOSIT_PAID_TYPE].includes(newTx.type) ? 'pay_principal' : newTx.type,
                entry_type: entryType,
                skip_finance_transaction: isCashless,
                fin_account_id: isCashless ? null : newTx.fin_account_id,
                debt_subject_id: targetSubjectId,
                transaction_date: toApiDateTimeValue(newTx.transaction_date)
            };
            const res = await financeApi.saveDebtTransaction(payload);
            if (res.data.status === 'success') {
                resetTransactionForm();
                if (targetSubjectId !== activeSubjectId) {
                    setActiveSubjectId(targetSubjectId);
                } else {
                    loadTransactions();
                }
                loadSubjects();
            }
        } catch (e) {
            alert(e.response?.data?.message || 'Lỗi khi lưu giao dịch');
        } finally {
            setSaving(false);
        }
    };

    const handleSaveQuick = async () => {
        if (!activeSubjectId || Number(quickForm.amount) <= 0 || !quickForm.transaction_date) {
            return alert('Vui lòng nhập số tiền và ngày giao dịch');
        }
        const isDeposit = quickForm.action === 'deposit';
        const entryType = isDeposit ? (quickForm.entry_type || DEPOSIT_PAID_TYPE) : 'goods_received';
        const fundAccountId = quickForm.fin_account_id || (fundAccounts.length === 1 ? String(fundAccounts[0].id) : '');
        if (entryType === DEPOSIT_PAID_TYPE && !fundAccountId) {
            return alert('Vui lòng chọn quỹ đã dùng để cọc tiền');
        }
        setSaving(true);
        try {
            await financeApi.saveDebtTransaction({
                id: quickForm.id,
                debt_subject_id: activeSubjectId,
                transaction_date: toApiDateTimeValue(quickForm.transaction_date),
                type: isDeposit ? 'pay_principal' : 'borrow',
                entry_type: entryType,
                amount: quickForm.amount,
                note: quickForm.note,
                fin_account_id: entryType === DEPOSIT_PAID_TYPE ? fundAccountId : null,
            });
            setQuickForm({ ...createEmptyQuickForm(), action: quickForm.action, fin_account_id: fundAccountId });
            loadTransactions();
            loadSubjects();
        } catch (e) {
            alert(e.response?.data?.message || 'Lỗi khi lưu giao dịch');
        } finally {
            setSaving(false);
        }
    };

    const handleDeleteTransaction = async (id) => {
        if (!window.confirm('Xóa giao dịch này?')) return;
        try {
            await financeApi.deleteDebtTransaction(id);
            if (newTx.id === id) resetTransactionForm();
            if (quickForm.id === id) setQuickForm(createEmptyQuickForm());
            loadTransactions();
            loadSubjects();
        } catch {
            alert('Lỗi khi xóa giao dịch');
        }
    };

    const activeSubject = subjects.find(s => s.id === activeSubjectId);
    const isGoodsDebtForm = newTx.type === GOODS_DEBT_TYPE;
    const isCashlessForm = isGoodsDebtForm || newTx.type === DEPOSIT_OPENING_TYPE;
    const isNewGoodsDebtSubject = newTx.debt_subject_id === NEW_GOODS_DEBT_SUBJECT_VALUE;
    const canSaveTransaction = !saving
        && Number(newTx.amount) > 0
        && (isCashlessForm || Boolean(newTx.fin_account_id))
        && (!isGoodsDebtForm || (Boolean(newTx.debt_subject_id) && (!isNewGoodsDebtSubject || Boolean(newTx.new_subject_name.trim()))));
    const quickAmount = Number(quickForm.amount) || 0;
    const currentBalance = activeSubject ? Number(activeSubject.remaining_debt) - Number(activeSubject.deposit_balance) : 0;
    const editedQuickTransaction = transactions.find(tx => tx.id === quickForm.id);
    const balanceAfterQuick = currentBalance + (editedQuickTransaction ? (editedQuickTransaction.type === 'borrow' ? -1 : 1) * Number(editedQuickTransaction.amount) : 0)
        + (quickForm.action === 'deposit' ? -quickAmount : quickAmount);

    return (
        <div className="p-4 md:p-6 bg-[#f8f9fa] min-h-screen font-sans">
            {/* Header */}
            <div className="mb-4 flex flex-col md:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                    <div className="size-10 bg-red-600 rounded-lg flex items-center justify-center text-white shadow-lg shadow-red-200">
                        <span className="material-symbols-outlined">account_balance_wallet</span>
                    </div>
                    <h1 className="text-[15px] font-bold text-gray-800 uppercase tracking-tight">Sổ quản lý vay nợ & tiền cọc</h1>
                </div>
                <div className="flex items-center gap-2">
                    <button
                        onClick={() => setStatsModalOpen(true)}
                        className="bg-white hover:bg-gray-50 text-gray-700 px-4 py-2 rounded-lg border border-gray-200 shadow-sm flex items-center gap-2 transition-all text-[13px] font-bold"
                    >
                        <span className="material-symbols-outlined text-[18px]">analytics</span>
                        Thống kê tổng hợp
                    </button>
                    <button
                        onClick={() => {
                            setEditingSubject({ id: null, name: '', interest_rate_percent: 0, initial_debt: 0 });
                            setSubjectModalOpen(true);
                        }}
                        className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-lg shadow-md shadow-red-100 flex items-center gap-2 transition-all text-[13px] font-bold"
                    >
                        <span className="material-symbols-outlined text-[18px]">person_add</span>
                        Thêm chủ nợ/xưởng
                    </button>
                </div>
            </div>

            {/* Top Row: Summary + Creditors */}
            <div className="flex flex-col lg:flex-row gap-4 mb-6 items-stretch">
                {/* Global Stats Group */}
                <div className="flex gap-3 shrink-0">
                    <div className="bg-white p-4 rounded-xl border border-gray-100 shadow-sm w-[190px]">
                        <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1">Tổng tôi còn nợ</p>
                        <h3 className="text-[16px] font-bold text-red-600 truncate">{formatCurrency(summary.total_debt)}</h3>
                    </div>
                    <div className="bg-white p-4 rounded-xl border border-gray-100 shadow-sm w-[190px]">
                        <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1">Tổng xưởng còn nợ tôi</p>
                        <h3 className="text-[16px] font-bold text-teal-600 truncate">{formatCurrency(summary.total_deposit)}</h3>
                    </div>
                    <div className="bg-white p-4 rounded-xl border border-gray-100 shadow-sm w-[190px]">
                        <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1">Tiền lãi trả hàng tháng</p>
                        <h3 className="text-[16px] font-bold text-orange-500 truncate">{formatCurrency(summary.total_monthly_interest)}</h3>
                    </div>
                </div>

                {/* Vertical Divider (Desktop Only) */}
                <div className="hidden lg:block w-px bg-gray-200 my-2 shadow-sm"></div>

                {/* Creditor Cards Scrollable Area */}
                <div className="flex-1 min-w-0 flex items-start">
                    <div className="flex gap-3 overflow-x-auto pb-2 custom-scrollbar w-full">
                        {subjects.map(sub => (
                            <div
                                key={sub.id}
                                onClick={() => setActiveSubjectId(sub.id)}
                                className={`min-w-[200px] flex-shrink-0 p-3 rounded-xl cursor-pointer transition-all border-2 relative group ${
                                    activeSubjectId === sub.id
                                    ? 'bg-white border-red-500 shadow-md shadow-red-50'
                                    : 'bg-white border-transparent shadow-sm hover:border-gray-200'
                                }`}
                            >
                                <div className="flex justify-between items-start mb-1.5">
                                    <h4 className="text-[14px] font-bold text-gray-800 truncate pr-6">{sub.name}</h4>
                                    <div className="absolute right-2 top-2 flex gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                                        <button
                                            onClick={(e) => { e.stopPropagation(); setEditingSubject(sub); setSubjectModalOpen(true); }}
                                            className="size-6 flex items-center justify-center rounded-full hover:bg-gray-100 text-gray-400 hover:text-blue-500"
                                        >
                                            <span className="material-symbols-outlined text-[14px]">edit</span>
                                        </button>
                                        <button
                                            onClick={(e) => { e.stopPropagation(); handleDeleteSubject(sub.id); }}
                                            className="size-6 flex items-center justify-center rounded-full hover:bg-gray-100 text-gray-400 hover:text-red-500"
                                        >
                                            <span className="material-symbols-outlined text-[14px]">delete</span>
                                        </button>
                                    </div>
                                </div>
                                <div className="space-y-0.5">
                                    <div className="flex justify-between gap-2 text-[12px]">
                                        <span className={Number(sub.deposit_balance) > 0 ? 'text-teal-700' : 'text-gray-500'}>
                                            {Number(sub.deposit_balance) > 0 ? 'Xưởng còn nợ tôi:' : 'Tôi còn nợ:'}
                                        </span>
                                        <span className={`font-bold ${Number(sub.deposit_balance) > 0 ? 'text-teal-700' : 'text-gray-700'}`}>
                                            {formatCurrency(Number(sub.deposit_balance) > 0 ? sub.deposit_balance : sub.remaining_debt)}
                                        </span>
                                    </div>
                                    {Number(sub.interest_rate_percent) > 0 && <div className="flex justify-between text-[11px]">
                                        <span className="text-gray-400">Lãi:</span>
                                        <span className="font-medium text-orange-500">{sub.interest_rate_percent}% | {formatCurrency(sub.monthly_interest)}</span>
                                    </div>}
                                </div>
                            </div>
                        ))}
                        {subjects.length === 0 && (
                            <div className="text-[13px] text-gray-400 italic py-4">Bấm "Thêm chủ nợ/xưởng" để quản lý các nguồn vay.</div>
                        )}
                    </div>
                </div>
            </div>

            {activeSubject && (
                <div id="workshop-entry-form" className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 mb-5">
                    <h2 className="text-[16px] font-bold text-gray-800 mb-4">
                        {quickForm.id ? 'Sửa giao dịch' : `Ghi giao dịch với ${activeSubject.name}`}
                    </h2>
                    <div className="flex flex-wrap gap-2 mb-4">
                        {[
                            ['deposit', 'Đã cọc cho xưởng'],
                            ['goods', 'Đã lấy hàng'],
                        ].map(([action, label]) => (
                            <button
                                key={action}
                                type="button"
                                onClick={() => {
                                    if (quickForm.action !== action) setQuickForm({ ...createEmptyQuickForm(), action, fin_account_id: quickForm.fin_account_id });
                                }}
                                className={`px-4 py-2 rounded-lg text-[13px] font-bold border ${quickForm.action === action ? 'bg-teal-600 border-teal-600 text-white' : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50'}`}
                            >{label}</button>
                        ))}
                    </div>
                    <form onSubmit={e => { e.preventDefault(); handleSaveQuick(); }}>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                            <label className="text-[12px] font-semibold text-gray-600">Số tiền
                                <input
                                    className="w-full mt-1 rounded-lg border-gray-200 text-[16px] font-bold"
                                    inputMode="numeric"
                                    placeholder="Nhập số tiền"
                                    value={quickForm.amount ? String(quickForm.amount).replace(/\B(?=(\d{3})+(?!\d))/g, '.') : ''}
                                    onChange={e => setQuickForm({ ...quickForm, amount: e.target.value.replace(/\D/g, '') })}
                                />
                            </label>
                            <label className="text-[12px] font-semibold text-gray-600">Ngày
                                <input type="datetime-local" className="w-full mt-1 rounded-lg border-gray-200 text-[13px]" value={quickForm.transaction_date} onChange={e => setQuickForm({ ...quickForm, transaction_date: e.target.value })} />
                            </label>
                            <label className="text-[12px] font-semibold text-gray-600">Ghi chú (nếu cần)
                                <input className="w-full mt-1 rounded-lg border-gray-200 text-[13px]" placeholder="Có thể để trống" value={quickForm.note} onChange={e => setQuickForm({ ...quickForm, note: e.target.value })} />
                            </label>
                        </div>
                        {quickForm.action === 'deposit' && quickForm.entry_type !== DEPOSIT_OPENING_TYPE && (
                            <div className="mt-3">
                                {fundAccounts.length === 1 ? (
                                    <p className="text-[12px] text-gray-500">Chi từ quỹ: <span className="font-semibold text-gray-700">{fundAccounts[0].name}</span></p>
                                ) : fundAccounts.length > 1 ? (
                                    <label className="text-[12px] font-semibold text-gray-600">Chi từ quỹ
                                        <select className="block w-full md:w-64 mt-1 rounded-lg border-gray-200 text-[13px]" value={quickForm.fin_account_id} onChange={e => setQuickForm({ ...quickForm, fin_account_id: e.target.value })}>
                                            <option value="">Chọn quỹ đã dùng</option>
                                            {fundAccounts.map(acc => <option key={acc.id} value={acc.id}>{acc.name}</option>)}
                                        </select>
                                    </label>
                                ) : (
                                    <p className="text-[12px] text-red-600">Cần tạo tài khoản tiền mặt hoặc ngân hàng trước khi ghi khoản cọc mới.</p>
                                )}
                            </div>
                        )}
                        {quickAmount > 0 && (
                            <p className="mt-4 text-[13px] text-gray-600">
                                Sau khi lưu: <strong className={balanceAfterQuick < 0 ? 'text-teal-700' : 'text-red-600'}>
                                    {balanceAfterQuick < 0 ? `Xưởng còn nợ tôi ${formatCurrency(-balanceAfterQuick)}` : balanceAfterQuick > 0 ? `Tôi còn nợ ${formatCurrency(balanceAfterQuick)}` : 'Đã cân bằng 0đ'}
                                </strong>
                            </p>
                        )}
                        <div className="mt-4 flex gap-2">
                            <button type="submit" disabled={saving || loading || quickAmount <= 0 || !quickForm.transaction_date || (quickForm.action === 'deposit' && quickForm.entry_type !== DEPOSIT_OPENING_TYPE && !quickForm.fin_account_id && fundAccounts.length !== 1)} className="bg-red-600 hover:bg-red-700 disabled:opacity-40 text-white px-5 py-2 rounded-lg text-[13px] font-bold">
                                {quickForm.id ? 'Lưu sửa' : 'Lưu giao dịch'}
                            </button>
                            {quickForm.id && <button type="button" onClick={() => setQuickForm(createEmptyQuickForm())} className="px-4 py-2 rounded-lg border border-gray-200 text-[13px] font-bold text-gray-600">Hủy sửa</button>}
                        </div>
                    </form>
                </div>
            )}

            {activeSubject && (
                <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden mb-5">
                    <div className="px-5 py-3 border-b border-gray-100 flex justify-between items-center gap-3">
                        <h2 className="text-[14px] font-bold text-gray-800">Lịch sử: {activeSubject.name}</h2>
                        <span className="text-[12px] text-gray-500">Số dư ban đầu: {formatCurrency(activeSubject.initial_debt)}</span>
                    </div>
                    <div className="overflow-x-auto max-h-[65vh] overflow-y-auto custom-scrollbar">
                        <table className="w-full min-w-[720px] text-left">
                            <thead className="sticky top-0 z-10 bg-gray-100 text-[12px] text-gray-600">
                                <tr>
                                    <th className="py-3 px-4">Ngày</th>
                                    <th className="py-3 px-4">Giao dịch</th>
                                    <th className="py-3 px-4">Ghi chú</th>
                                    <th className="py-3 px-4 text-right">Số tiền</th>
                                    <th className="py-3 px-4 text-right">Còn nợ sau giao dịch</th>
                                    <th className="py-3 px-4 text-center">Sửa/Xóa</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                                {transactions.length === 0 ? (
                                    <tr><td colSpan="6" className="py-12 text-center text-gray-400 text-[13px]">Chưa có giao dịch.</td></tr>
                                ) : transactions.map(tx => {
                                    const label = isGoodsDebtTransaction(tx) ? 'Đã lấy hàng'
                                        : [DEPOSIT_OPENING_TYPE, DEPOSIT_PAID_TYPE].includes(tx.entry_type) ? 'Đã cọc cho xưởng'
                                            : tx.entry_type === DEPOSIT_REFUND_TYPE ? 'Xưởng hoàn cọc'
                                                : tx.type === 'borrow' ? 'Vay tiền'
                                                    : tx.type === 'pay_principal' ? 'Trả nợ gốc' : 'Trả tiền lãi';
                                    return (
                                        <tr key={tx.id} className="hover:bg-gray-50 text-[13px]">
                                            <td className="py-3 px-4 text-gray-500 whitespace-nowrap">{formatDateString(tx.transaction_date)}</td>
                                            <td className="py-3 px-4 font-semibold text-gray-800">{label}</td>
                                            <td className="py-3 px-4 text-gray-600">{tx.note || '—'}</td>
                                            <td className="py-3 px-4 text-right font-bold whitespace-nowrap">{formatCurrency(tx.amount)}</td>
                                            <td className={`py-3 px-4 text-right font-bold whitespace-nowrap ${Number(tx.deposit_balance) > 0 ? 'text-teal-700' : 'text-red-600'}`}>
                                                {Number(tx.deposit_balance) > 0 ? `Xưởng nợ tôi ${formatCurrency(tx.deposit_balance)}` : Number(tx.remaining_debt) > 0 ? `Tôi còn nợ ${formatCurrency(tx.remaining_debt)}` : '0đ'}
                                            </td>
                                            <td className="py-3 px-4 text-center whitespace-nowrap">
                                                <button onClick={() => handleEditTransaction(tx)} className="text-blue-600 hover:bg-blue-50 rounded p-1" title="Sửa giao dịch"><span className="material-symbols-outlined text-[18px]">edit</span></button>
                                                <button onClick={() => handleDeleteTransaction(tx.id)} className="text-red-600 hover:bg-red-50 rounded p-1" title="Xóa giao dịch"><span className="material-symbols-outlined text-[18px]">delete</span></button>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {activeSubject && (
                <div id="advanced-transaction-form" className="bg-white rounded-xl shadow-sm border border-gray-200 mb-5">
                    <button type="button" onClick={() => setAdvancedOpen(!advancedOpen)} className="w-full px-5 py-3 text-left text-[13px] font-semibold text-gray-600 flex justify-between items-center">
                        {newTx.id ? 'Sửa giao dịch vay/trả khác' : 'Giao dịch vay/trả khác'}
                        <span className="material-symbols-outlined text-[18px]">{advancedOpen ? 'expand_less' : 'expand_more'}</span>
                    </button>
                    {advancedOpen && (
                        <form onSubmit={e => { e.preventDefault(); handleSaveTransaction(); }} className="border-t border-gray-100 p-5">
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                                <label className="text-[12px] font-semibold text-gray-600">Loại giao dịch
                                    <select className="block w-full mt-1 rounded-lg border-gray-200 text-[13px]" value={newTx.type} onChange={e => setNewTx({ ...newTx, type: e.target.value, amount: '', fin_account_id: '' })}>
                                        <option value="borrow">Vay tiền</option>
                                        <option value="pay_principal">Trả nợ gốc</option>
                                        <option value="pay_interest">Trả tiền lãi</option>
                                        <option value={DEPOSIT_REFUND_TYPE}>Xưởng hoàn cọc</option>
                                        <option value={DEPOSIT_OPENING_TYPE}>Cọc cũ chưa ghi sổ</option>
                                        <option value={DEPOSIT_PAID_TYPE}>Đã cọc cho xưởng</option>
                                        <option value={GOODS_DEBT_TYPE}>Đã lấy hàng</option>
                                    </select>
                                </label>
                                <label className="text-[12px] font-semibold text-gray-600">Số tiền
                                    <input className="block w-full mt-1 rounded-lg border-gray-200 text-[13px]" inputMode="numeric" placeholder="Nhập số tiền" value={newTx.amount ? String(newTx.amount).replace(/\B(?=(\d{3})+(?!\d))/g, '.') : ''} onChange={e => setNewTx({ ...newTx, amount: e.target.value.replace(/\D/g, '') })} />
                                </label>
                                <label className="text-[12px] font-semibold text-gray-600">Ngày
                                    <input type="datetime-local" className="block w-full mt-1 rounded-lg border-gray-200 text-[13px]" value={newTx.transaction_date} onChange={e => setNewTx({ ...newTx, transaction_date: e.target.value })} />
                                </label>
                                {!isCashlessForm && <label className="text-[12px] font-semibold text-gray-600">Tài khoản quỹ
                                    <select className="block w-full mt-1 rounded-lg border-gray-200 text-[13px]" value={newTx.fin_account_id} onChange={e => setNewTx({ ...newTx, fin_account_id: e.target.value })}>
                                        <option value="">Chọn tài khoản</option>
                                        {fundAccounts.map(acc => <option key={acc.id} value={acc.id}>{acc.name}</option>)}
                                    </select>
                                </label>}
                                {isGoodsDebtForm && <label className="text-[12px] font-semibold text-gray-600">Xưởng
                                    <select className="block w-full mt-1 rounded-lg border-gray-200 text-[13px]" value={newTx.debt_subject_id} onChange={e => setNewTx({ ...newTx, debt_subject_id: e.target.value })}>
                                        <option value="">Chọn xưởng</option>
                                        {subjects.map(sub => <option key={sub.id} value={sub.id}>{sub.name}</option>)}
                                    </select>
                                </label>}
                                <label className="text-[12px] font-semibold text-gray-600">Ghi chú (nếu cần)
                                    <input className="block w-full mt-1 rounded-lg border-gray-200 text-[13px]" value={newTx.note} onChange={e => setNewTx({ ...newTx, note: e.target.value })} />
                                </label>
                            </div>
                            <div className="flex gap-2 mt-4">
                                <button type="submit" disabled={!canSaveTransaction} className="bg-red-600 text-white rounded-lg px-5 py-2 text-[13px] font-bold disabled:opacity-40">{newTx.id ? 'Lưu sửa' : 'Lưu giao dịch'}</button>
                                {newTx.id && <button type="button" onClick={resetTransactionForm} className="border border-gray-200 rounded-lg px-4 py-2 text-[13px] font-semibold">Hủy sửa</button>}
                            </div>
                        </form>
                    )}
                </div>
            )}

            {/* Creditor Config Modal */}
            {subjectModalOpen && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in">
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden transform transition-all translate-y-0 scale-100">
                        <div className="px-6 py-4 border-b border-gray-100 flex justify-between items-center bg-gray-50/50">
                            <h3 className="font-bold text-[15px] text-gray-800 uppercase tracking-tight">{editingSubject.id ? 'Sửa thông tin chủ nợ/xưởng' : 'Khai báo chủ nợ/xưởng mới'}</h3>
                            <button onClick={() => setSubjectModalOpen(false)} className="text-gray-400 hover:text-gray-900 transition-colors"><span className="material-symbols-outlined text-[20px]">close</span></button>
                        </div>
                        <div className="p-6 space-y-4">
                            <div>
                                <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">Tên Chủ Nợ / Xưởng</label>
                                <input
                                    type="text"
                                    className="w-full border-gray-200 rounded-lg focus:ring-red-500 focus:border-red-500 text-[13px] py-2.5"
                                    placeholder="VD: Hương, Xưởng A Nghĩa, Xưởng Hiếu Khuyên..."
                                    value={editingSubject.name}
                                    onChange={e => setEditingSubject({...editingSubject, name: e.target.value})}
                                />
                            </div>
                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">Lãi suất (% / Tháng)</label>
                                    <div className="relative">
                                        <input
                                            type="number"
                                            step="0.01"
                                            className="w-full border-gray-200 rounded-lg focus:ring-red-500 focus:border-red-500 text-[13px] py-2.5 pr-8"
                                            value={editingSubject.interest_rate_percent}
                                            onChange={e => setEditingSubject({...editingSubject, interest_rate_percent: e.target.value})}
                                        />
                                        <span className="absolute right-3 top-2.5 text-gray-400 text-[13px]">%</span>
                                    </div>
                                </div>
                                <div>
                                    <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">Dư nợ ban đầu (đ)</label>
                                    <input
                                        type="number"
                                        className="w-full border-gray-200 rounded-lg focus:ring-red-500 focus:border-red-500 text-[13px] py-2.5"
                                        value={editingSubject.initial_debt}
                                        onChange={e => setEditingSubject({...editingSubject, initial_debt: e.target.value})}
                                    />
                                </div>
                            </div>
                        </div>
                        <div className="p-6 bg-gray-50 border-t border-gray-100 flex justify-end gap-3">
                            <button onClick={() => setSubjectModalOpen(false)} className="px-4 py-2 text-[13px] font-bold text-gray-500 hover:text-gray-800 transition-colors uppercase">Hủy bỏ</button>
                            <button
                                onClick={handleSaveSubject}
                                className="bg-red-600 hover:bg-red-700 text-white px-6 py-2 rounded-lg text-[13px] font-bold shadow-md shadow-red-100 transition-all uppercase tracking-wide"
                            >
                                {editingSubject.id ? 'Cập nhật ngay' : 'Lưu lại'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Total Summary Statistics Modal */}
            {statsModalOpen && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in">
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl overflow-hidden flex flex-col max-h-[90vh]">
                        <div className="px-6 py-4 border-b border-gray-100 flex justify-between items-center bg-gray-50/50">
                            <div className="flex items-center gap-2">
                                <span className="material-symbols-outlined text-orange-500">query_stats</span>
                                <h3 className="font-bold text-[15px] text-gray-800 uppercase tracking-tight">Thống kê chi tiết vay nợ</h3>
                            </div>
                            <button onClick={() => setStatsModalOpen(false)} className="text-gray-400 hover:text-gray-900"><span className="material-symbols-outlined text-[20px]">close</span></button>
                        </div>
                        <div className="p-6 overflow-y-auto custom-scrollbar">
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
                                <div className="bg-red-50 p-5 rounded-2xl border border-red-100 text-center">
                                    <p className="text-[11px] font-bold text-red-600/70 uppercase tracking-widest mb-1.5">Tổng nợ tất cả</p>
                                    <h2 className="text-[24px] font-black text-red-700 tracking-tight">{formatCurrency(summary.total_debt)}</h2>
                                </div>
                                <div className="bg-orange-50 p-5 rounded-2xl border border-orange-100 text-center">
                                    <p className="text-[11px] font-bold text-orange-600/70 uppercase tracking-widest mb-1.5">Lãi chi trả hàng tháng</p>
                                    <h2 className="text-[24px] font-black text-orange-700 tracking-tight">{formatCurrency(summary.total_monthly_interest)}</h2>
                                </div>
                                <div className="bg-teal-50 p-5 rounded-2xl border border-teal-100 text-center">
                                    <p className="text-[11px] font-bold text-teal-600/70 uppercase tracking-widest mb-1.5">Tổng xưởng còn nợ tôi</p>
                                    <h2 className="text-[24px] font-black text-teal-700 tracking-tight">{formatCurrency(summary.total_deposit)}</h2>
                                </div>
                            </div>

                            <table className="w-full text-left border-collapse">
                                <thead>
                                    <tr className="bg-gray-50">
                                        <th className="py-3 px-4 text-[11px] font-bold text-gray-400 uppercase tracking-widest border-b border-gray-100">Chủ nợ</th>
                                        <th className="py-3 px-4 text-[11px] font-bold text-gray-400 uppercase tracking-widest border-b border-gray-100 text-right">Lãi suất</th>
                                        <th className="py-3 px-4 text-[11px] font-bold text-gray-400 uppercase tracking-widest border-b border-gray-100 text-right">Dư nợ hiện tại</th>
                                        <th className="py-3 px-4 text-[11px] font-bold text-gray-400 uppercase tracking-widest border-b border-gray-100 text-right">Xưởng còn nợ tôi</th>
                                        <th className="py-3 px-4 text-[11px] font-bold text-gray-400 uppercase tracking-widest border-b border-gray-100 text-right">Lãi cần trả hàng tháng</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {subjects.map(sub => (
                                        <tr key={sub.id} className="hover:bg-gray-50 transition-colors">
                                            <td className="py-4 px-4 text-[13px] font-bold text-gray-800">{sub.name}</td>
                                            <td className="py-4 px-4 text-[13px] text-right font-medium text-gray-500">{sub.interest_rate_percent}%/tháng</td>
                                            <td className="py-4 px-4 text-[14px] text-right font-bold text-red-600 font-numeric">{formatCurrency(sub.remaining_debt)}</td>
                                            <td className="py-4 px-4 text-[14px] text-right font-bold text-teal-600 font-numeric">{formatCurrency(sub.deposit_balance)}</td>
                                            <td className="py-4 px-4 text-[14px] text-right font-bold text-orange-500 font-numeric">{formatCurrency(sub.monthly_interest)}</td>
                                        </tr>
                                    ))}
                                    <tr className="bg-gray-50/80">
                                        <td colSpan="2" className="py-5 px-4 text-[13px] font-black text-gray-900 uppercase">TỔNG CỘNG HÀNG THÁNG</td>
                                        <td className="py-5 px-4 text-[18px] text-right font-black text-red-700 border-t-2 border-red-200 font-numeric">{formatCurrency(summary.total_debt)}</td>
                                            <td className="py-5 px-4 text-[18px] text-right font-black text-teal-700 border-t-2 border-teal-200 font-numeric">{formatCurrency(summary.total_deposit)}</td>
                                        <td className="py-5 px-4 text-[18px] text-right font-black text-orange-700 border-t-2 border-orange-200 font-numeric">{formatCurrency(summary.total_monthly_interest)}</td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                        <div className="p-6 bg-gray-50 border-t border-gray-100 text-right">
                            <button onClick={() => setStatsModalOpen(false)} className="bg-[#1e293b] text-white px-8 py-2.5 rounded-xl text-[13px] font-bold hover:opacity-90 transition-all uppercase tracking-widest">Đóng bảng</button>
                        </div>
                    </div>
                </div>
            )}

            <style jsx="true">{`
              .font-numeric { font-variant-numeric: tabular-nums; }
            `}</style>
        </div>
    );
}
