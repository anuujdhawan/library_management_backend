const jwt = require('jsonwebtoken');
const User = require('../models/User');

// Generate JWT
const generateToken = (id) => {
    return jwt.sign({ id }, process.env.JWT_SECRET, {
        expiresIn: '30d',
    });
};

const normalizeValue = (value) => String(value || '').trim().toLowerCase();

const getEnumMatch = (pathName, value) => {
    if (!value) return undefined;

    const enumValues = User.schema.path(pathName)?.enumValues || [];
    return enumValues.find((entry) => normalizeValue(entry) === normalizeValue(value));
};

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const buildExactMatchRegex = (value) => new RegExp(`^${escapeRegex(value)}$`, 'i');

// @desc    Register a new user
// @route   POST /api/auth/register
// @access  Public
const registerUser = async (req, res) => {
    const { name, email, password } = req.body;

    try {
        if (!name || !email || !password) {
            return res.status(400).json({ message: 'Please add all fields' });
        }

        if (password.length < 6) {
            return res.status(400).json({ message: 'Password must be at least 6 characters long' });
        }

        // Check if user exists
        const userExists = await User.findOne({ email });

        if (userExists) {
            return res.status(400).json({ message: 'User already exists' });
        }

        const adminRole = getEnumMatch('role', 'Admin') || 'Admin';
        const memberRole = getEnumMatch('role', 'Member') || 'Member';
        const adminExists = await User.findOne({ role: buildExactMatchRegex(adminRole) });

        // Create user
        const userData = {
            name: name.trim(),
            email: email.trim(),
            password,
            role: adminExists ? memberRole : adminRole,
        };

        const user = await User.create(userData);

        if (user) {
            res.status(201).json({
                _id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                token: generateToken(user._id)
            });
        } else {
            res.status(400).json({ message: 'Invalid user data' });
        }
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error during registration' });
    }
};

// @desc    Create a member or librarian
// @route   POST /api/users
// @access  Private (Admin, Librarian)
const createUser = async (req, res) => {
    const { name, email, password, role } = req.body;

    try {
        if (!name || !email || !password) {
            return res.status(400).json({ message: 'Please add all fields' });
        }

        if (password.length < 6) {
            return res.status(400).json({ message: 'Password must be at least 6 characters long' });
        }

        const requestedRole = getEnumMatch('role', role || 'Member');
        if (!requestedRole) {
            return res.status(400).json({ message: 'Invalid role provided' });
        }

        const normalizedRequestedRole = normalizeValue(requestedRole);
        const normalizedCreatorRole = normalizeValue(req.user.role);

        if (normalizedRequestedRole === 'admin') {
            return res.status(403).json({ message: 'Admin accounts cannot be created from this screen' });
        }

        if (normalizedRequestedRole === 'librarian' && normalizedCreatorRole !== 'admin') {
            return res.status(403).json({ message: 'Only Admins can create Librarian accounts' });
        }

        const userExists = await User.findOne({ email });
        if (userExists) {
            return res.status(400).json({ message: 'User already exists' });
        }

        const user = await User.create({
            name: name.trim(),
            email: email.trim(),
            password,
            role: requestedRole,
        });

        res.status(201).json({
            _id: user._id,
            name: user.name,
            email: user.email,
            role: user.role,
            status: user.status,
            createdAt: user.createdAt,
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error while creating user' });
    }
};

// @desc    Authenticate a user
// @route   POST /api/auth/login
// @access  Public
const loginUser = async (req, res) => {
    const { email, password } = req.body;

    try {
        // Check for user email
        const user = await User.findOne({ email });

        // Check password match
        if (user && (await user.matchPassword(password))) {

            // Check if member is suspended
            if (normalizeValue(user.status) === 'suspended') {
                return res.status(403).json({ message: 'Account suspended. Please contact Admin.' });
            }

            res.json({
                _id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                token: generateToken(user._id)
            });
        } else {
            res.status(401).json({ message: 'Invalid credentials' });
        }
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error during login' });
    }
};

// @desc    Get user data
// @route   GET /api/auth/me
// @access  Private
const getMe = async (req, res) => {
    res.status(200).json(req.user);
};

// @desc    Change current user's password
// @route   POST /api/auth/change-password
// @access  Private
const changePassword = async (req, res) => {
    const { currentPassword, newPassword } = req.body;

    try {
        if (!currentPassword || !newPassword) {
            return res.status(400).json({ message: 'Current password and new password are required' });
        }

        if (newPassword.length < 6) {
            return res.status(400).json({ message: 'New password must be at least 6 characters long' });
        }

        const user = await User.findById(req.user._id);
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        const passwordMatches = await user.matchPassword(currentPassword);
        if (!passwordMatches) {
            return res.status(400).json({ message: 'Current password is incorrect' });
        }

        const samePassword = await user.matchPassword(newPassword);
        if (samePassword) {
            return res.status(400).json({ message: 'New password must be different from the current password' });
        }

        user.password = newPassword;
        await user.save();

        res.json({ message: 'Password updated successfully' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error while updating password' });
    }
};

// @desc    Get all users (Members)
// @route   GET /api/users
// @access  Private (Admin, Librarian)
const getUsers = async (req, res) => {
    try {
        const query = {};
        const roleValue = req.query.role ? getEnumMatch('role', req.query.role) : undefined;

        if (req.query.role && !roleValue) {
            return res.status(400).json({ message: 'Invalid role filter provided' });
        }

        if (roleValue) {
            query.role = buildExactMatchRegex(roleValue);
        }

        if (req.query.search) {
            const searchRegex = new RegExp(escapeRegex(req.query.search), 'i');
            query.$or = [
                { name: searchRegex },
                { email: searchRegex },
            ];
        }

        const users = await User.find(query).select('-password').sort({ createdAt: -1 });
        res.json(users);
    } catch (error) {
        res.status(500).json({ message: 'Server Error fetching users' });
    }
};

// @desc    Update user status (Suspend/Activate)
// @route   PUT /api/users/:id
// @access  Private (Admin, Librarian)
const updateUserStatus = async (req, res) => {
    try {
        const user = await User.findById(req.params.id);
        const statusValue = req.body.status ? getEnumMatch('status', req.body.status) : undefined;

        if (req.body.status && !statusValue) {
            return res.status(400).json({ message: 'Invalid status provided' });
        }

        if (user) {
            if (normalizeValue(user.role) === 'admin') {
                return res.status(400).json({ message: 'Admin accounts cannot be suspended' });
            }

            if (String(user._id) === String(req.user._id) && normalizeValue(statusValue) === 'suspended') {
                return res.status(400).json({ message: 'You cannot suspend your own account' });
            }

            if (statusValue) {
                user.status = statusValue;
            }
            const updatedUser = await user.save();
            res.json({
                _id: updatedUser._id,
                name: updatedUser.name,
                email: updatedUser.email,
                role: updatedUser.role,
                status: updatedUser.status,
            });
        } else {
            res.status(404).json({ message: 'User not found' });
        }
    } catch (error) {
        res.status(500).json({ message: 'Server Error updating user status' });
    }
}

// @desc    Reset a managed user's password
// @route   PUT /api/users/:id/password
// @access  Private (Admin, Librarian)
const resetUserPassword = async (req, res) => {
    const { newPassword } = req.body;

    try {
        if (!newPassword) {
            return res.status(400).json({ message: 'New password is required' });
        }

        if (newPassword.length < 6) {
            return res.status(400).json({ message: 'New password must be at least 6 characters long' });
        }

        const user = await User.findById(req.params.id);
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }

        const targetRole = normalizeValue(user.role);
        const requesterRole = normalizeValue(req.user.role);

        if (targetRole === 'admin') {
            return res.status(400).json({ message: 'Admin passwords cannot be reset from this screen' });
        }

        if (requesterRole === 'librarian' && targetRole !== 'member') {
            return res.status(403).json({ message: 'Librarians can reset Member passwords only' });
        }

        user.password = newPassword;
        await user.save();

        res.json({ message: 'Password reset successfully' });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server error while resetting password' });
    }
};

module.exports = {
    registerUser,
    createUser,
    loginUser,
    getMe,
    changePassword,
    getUsers,
    updateUserStatus,
    resetUserPassword
};
