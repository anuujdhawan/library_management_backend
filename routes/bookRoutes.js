const express = require('express');
const router = express.Router();
const {
    getBooks,
    getBookById,
    createBook,
    updateBook,
    deleteBook,
} = require('../controllers/bookController');
const { protect, authorize } = require('../middleware/authMiddleware');

// Public routes (or could be restricted to logged in users depending on strictness)
router.route('/').get(getBooks);
router.route('/:id').get(getBookById);

// Protected & Role-restricted routes
router.route('/').post(protect, authorize('Admin', 'Librarian'), createBook);
router.route('/:id').put(protect, authorize('Admin', 'Librarian'), updateBook);
router.route('/:id').delete(protect, authorize('Admin', 'Librarian'), deleteBook);

module.exports = router;
