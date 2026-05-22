const Transaction = require('../models/Transaction');
const Book = require('../models/Book');
const User = require('../models/User');

const ACTIVE_TRANSACTION_STATUSES = ['Issued', 'Renewed'];
const DAY_IN_MS = 24 * 60 * 60 * 1000;
const normalizeValue = (value) => String(value || '').trim().toLowerCase();
const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const calculateFine = (dueDate, compareDate = new Date()) => {
    const due = startOfDay(new Date(dueDate));
    const current = startOfDay(new Date(compareDate));
    const diff = current - due;

    if (diff <= 0) {
        return 0;
    }

    return Math.ceil(diff / DAY_IN_MS);
};

const serializeTransaction = (transaction) => {
    const transactionData = transaction.toObject ? transaction.toObject() : transaction;
    const isActive = ACTIVE_TRANSACTION_STATUSES.includes(transactionData.status);
    const currentFineAmount = isActive ? calculateFine(transactionData.dueDate) : transactionData.fineAmount;

    return {
        ...transactionData,
        isOverdue: isActive && currentFineAmount > 0,
        currentFineAmount,
    };
};

const populateTransaction = (transactionId) => Transaction.findById(transactionId)
    .populate('book', 'title author isbn category')
    .populate('member', 'name email role status')
    .populate('issuedBy', 'name email role');

// @desc    Issue a book to a member
// @route   POST /api/transactions/issue
// @access  Private (Librarian, Admin)
const issueBook = async (req, res) => {
    try {
        const { bookId, memberId, daysToReturn = 14 } = req.body;
        const parsedDaysToReturn = Number(daysToReturn);

        // 1. Validate inputs
        if (!bookId || !memberId) {
            return res.status(400).json({ message: 'Please provide bookId and memberId' });
        }

        if (!Number.isInteger(parsedDaysToReturn) || parsedDaysToReturn < 1 || parsedDaysToReturn > 30) {
            return res.status(400).json({ message: 'Loan period must be between 1 and 30 days' });
        }

        // 2. Find Book and Member
        const book = await Book.findById(bookId);
        const member = await User.findById(memberId);

        if (!book || !member) {
            return res.status(404).json({ message: 'Book or Member not found' });
        }

        if (normalizeValue(member.role) !== 'member') {
            return res.status(400).json({ message: 'Selected user is not a member' });
        }

        // 3. Check member status and book availability
        if (normalizeValue(member.status) === 'suspended') {
            return res.status(400).json({ message: 'Cannot issue book to a suspended member' });
        }
        if (book.availableCopies < 1) {
            return res.status(400).json({ message: 'No copies of this book are currently available' });
        }

        const existingIssue = await Transaction.findOne({
            book: bookId,
            member: memberId,
            status: { $in: ACTIVE_TRANSACTION_STATUSES },
        });

        if (existingIssue) {
            return res.status(400).json({ message: 'This member already has an active loan for the selected book' });
        }

        // 4. Create Transaction
        const dueDate = new Date();
        dueDate.setDate(dueDate.getDate() + parsedDaysToReturn);

        const transaction = new Transaction({
            book: bookId,
            member: memberId,
            issuedBy: req.user._id, // Set by the auth middleware
            dueDate: dueDate,
            status: 'Issued'
        });

        const createdTransaction = await transaction.save();

        // 5. Update Book Inventory
        book.availableCopies -= 1;
        await book.save();

        const populatedTransaction = await populateTransaction(createdTransaction._id);
        res.status(201).json(serializeTransaction(populatedTransaction));
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error while issuing book' });
    }
};

// @desc    Return a book
// @route   POST /api/transactions/return
// @access  Private (Librarian, Admin)
const returnBook = async (req, res) => {
    try {
        const { transactionId } = req.body;

        if (!transactionId) {
            return res.status(400).json({ message: 'Please provide transactionId' });
        }

        const transaction = await Transaction.findById(transactionId).populate('book member issuedBy');

        if (!transaction) {
            return res.status(404).json({ message: 'Transaction not found' });
        }

        if (!ACTIVE_TRANSACTION_STATUSES.includes(transaction.status)) {
            return res.status(400).json({ message: 'Book is already returned' });
        }

        const today = new Date();
        const fineAmount = calculateFine(transaction.dueDate, today);
        transaction.fineAmount = fineAmount;

        transaction.returnDate = today;
        transaction.status = 'Returned';
        if (fineAmount === 0) {
            transaction.finePaid = true;
        }

        await transaction.save();

        // Restore Book Inventory
        const book = await Book.findById(transaction.book._id);
        if (book) {
            book.availableCopies = Math.min(book.availableCopies + 1, book.totalCopies);
            await book.save();
        }

        const populatedTransaction = await populateTransaction(transaction._id);
        res.status(200).json(serializeTransaction(populatedTransaction));

    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error while returning book' });
    }
}

// @desc    Renew an active book loan
// @route   POST /api/transactions/renew
// @access  Private (Member, Librarian, Admin)
const renewBook = async (req, res) => {
    try {
        const { transactionId, extraDays = 7 } = req.body;
        const parsedExtraDays = Number(extraDays);

        if (!transactionId) {
            return res.status(400).json({ message: 'Please provide transactionId' });
        }

        if (!Number.isInteger(parsedExtraDays) || parsedExtraDays < 1 || parsedExtraDays > 30) {
            return res.status(400).json({ message: 'Renewal period must be between 1 and 30 days' });
        }

        const transaction = await Transaction.findById(transactionId).populate('book member issuedBy');

        if (!transaction) {
            return res.status(404).json({ message: 'Transaction not found' });
        }

        if (normalizeValue(req.user.role) === 'member' && String(transaction.member._id) !== String(req.user._id)) {
            return res.status(403).json({ message: 'You can only renew your own loans' });
        }

        if (!ACTIVE_TRANSACTION_STATUSES.includes(transaction.status)) {
            return res.status(400).json({ message: 'Only active loans can be renewed' });
        }

        if (normalizeValue(transaction.member.status) === 'suspended') {
            return res.status(400).json({ message: 'Suspended members cannot renew books' });
        }

        if (calculateFine(transaction.dueDate) > 0) {
            return res.status(400).json({ message: 'Overdue books must be returned before they can be renewed' });
        }

        const dueDate = new Date(transaction.dueDate);
        dueDate.setDate(dueDate.getDate() + parsedExtraDays);

        transaction.dueDate = dueDate;
        transaction.status = 'Renewed';
        await transaction.save();

        const populatedTransaction = await populateTransaction(transaction._id);
        res.status(200).json(serializeTransaction(populatedTransaction));
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error while renewing book' });
    }
};

// @desc    Get member transactions (History)
// @route   GET /api/transactions/my-history
// @access  Private (Member)
const getMyHistory = async (req, res) => {
    try {
        const transactions = await Transaction.find({ member: req.user._id })
            .populate('book', 'title author isbn category')
            .populate('issuedBy', 'name email role')
            .sort({ issueDate: -1 });

        res.status(200).json(transactions.map(serializeTransaction));
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error fetching history' });
    }
}

// @desc    Get all transactions for reporting and circulation
// @route   GET /api/transactions
// @access  Private (Librarian, Admin)
const getTransactions = async (req, res) => {
    try {
        const query = {};

        if (req.query.memberId) {
            query.member = req.query.memberId;
        }

        if (req.query.activeOnly === 'true') {
            query.status = { $in: ACTIVE_TRANSACTION_STATUSES };
        } else if (req.query.status && req.query.status !== 'Overdue') {
            query.status = req.query.status;
        }

        const transactions = await Transaction.find(query)
            .populate('book', 'title author isbn category')
            .populate('member', 'name email role status')
            .populate('issuedBy', 'name email role')
            .sort({ issueDate: -1, createdAt: -1 });

        const serializedTransactions = transactions.map(serializeTransaction);

        if (req.query.status === 'Overdue') {
            return res.status(200).json(serializedTransactions.filter((transaction) => transaction.isOverdue));
        }

        res.status(200).json(serializedTransactions);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error fetching transactions' });
    }
};

module.exports = {
    issueBook,
    returnBook,
    renewBook,
    getMyHistory,
    getTransactions
}
