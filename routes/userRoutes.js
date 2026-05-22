const express = require('express');
const router = express.Router();
const { createUser, getUsers, updateUserStatus, resetUserPassword } = require('../controllers/authController');
const { protect, authorize } = require('../middleware/authMiddleware');

router.route('/')
    .get(protect, authorize('Admin', 'Librarian'), getUsers)
    .post(protect, authorize('Admin', 'Librarian'), createUser);

router.route('/:id').put(protect, authorize('Admin', 'Librarian'), updateUserStatus);
router.route('/:id/password').put(protect, authorize('Admin', 'Librarian'), resetUserPassword);

module.exports = router;
