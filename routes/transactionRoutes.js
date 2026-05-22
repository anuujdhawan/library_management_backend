const express = require('express');
const router = express.Router();
const {
    getTransactions,
    issueBook,
    returnBook,
    renewBook,
    getMyHistory
} = require('../controllers/transactionController');
const { protect, authorize } = require('../middleware/authMiddleware');

// Librarian/Admin actions
router.route('/').get(protect, authorize('Admin', 'Librarian'), getTransactions);
router.route('/issue').post(protect, authorize('Admin', 'Librarian'), issueBook);
router.route('/return').post(protect, authorize('Admin', 'Librarian'), returnBook);

// Member actions
router.route('/renew').post(protect, authorize('Member', 'Librarian', 'Admin'), renewBook);
router.route('/my-history').get(protect, authorize('Member', 'Librarian', 'Admin'), getMyHistory);

module.exports = router;
