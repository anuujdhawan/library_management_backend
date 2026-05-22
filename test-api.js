const dotenv = require('dotenv');
const mongoose = require('mongoose');
const connectDB = require('./config/db');
const User = require('./models/User');

dotenv.config();

const API_URL = `http://localhost:${process.env.PORT || 5001}/api`;
const TEST_PREFIX = `codex-${Date.now()}`;
const TEST_PASSWORD = 'password123';
const MEMBER_UPDATED_PASSWORD = 'password456';
const MEMBER_RESET_PASSWORD = 'password789';

const request = async (path, options = {}) => {
    const response = await fetch(`${API_URL}${path}`, {
        ...options,
        headers: {
            'Content-Type': 'application/json',
            ...(options.headers || {}),
        },
    });

    const rawBody = await response.text();
    const data = rawBody ? JSON.parse(rawBody) : {};

    if (!response.ok) {
        throw new Error(data.message || `${response.status} ${response.statusText}`);
    }

    return data;
};

const ensureTestAdmin = async () => {
    const email = `${TEST_PREFIX}-admin@test.com`;
    const admin = await User.create({
        name: 'Codex Test Admin',
        email,
        password: TEST_PASSWORD,
        role: 'Admin',
        status: 'Active',
    });

    return { email: admin.email, password: TEST_PASSWORD };
};

async function runTests() {
    console.log('Testing complete backend workflow...');

    try {
        await connectDB();

        const adminCredentials = await ensureTestAdmin();

        console.log('-- Logging in as Admin');
        const loginData = await request('/auth/login', {
            method: 'POST',
            body: JSON.stringify(adminCredentials),
        });
        const token = loginData.token;
        console.log('✓ Admin login successful');

        const authHeaders = { Authorization: `Bearer ${token}` };

        console.log('-- Creating a member via protected user management');
        const memberData = await request('/users', {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                name: 'Codex Test Member',
                email: `${TEST_PREFIX}-member@test.com`,
                password: TEST_PASSWORD,
                role: 'Member',
            }),
        });
        console.log('✓ Member created');

        console.log('-- Creating a book');
        const bookData = await request('/books', {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                title: 'Codex Test Book',
                author: 'QA Runner',
                isbn: `ISBN-${TEST_PREFIX}`,
                category: 'Testing',
                publishedYear: 2025,
                totalCopies: 3,
                location: 'Aisle QA',
            }),
        });
        console.log('✓ Book created');

        console.log('-- Issuing the book');
        const issuedTransaction = await request('/transactions/issue', {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                bookId: bookData._id,
                memberId: memberData._id,
                daysToReturn: 14,
            }),
        });
        console.log('✓ Book issued');

        console.log('-- Logging in as the created Member');
        const memberLoginData = await request('/auth/login', {
            method: 'POST',
            body: JSON.stringify({
                email: memberData.email,
                password: TEST_PASSWORD,
            }),
        });
        const memberHeaders = { Authorization: `Bearer ${memberLoginData.token}` };
        console.log('✓ Member login successful');

        console.log('-- Fetching member history');
        const memberHistory = await request('/transactions/my-history', {
            method: 'GET',
            headers: memberHeaders,
        });
        if (!memberHistory.some((transaction) => transaction._id === issuedTransaction._id)) {
            throw new Error('Issued transaction missing from member history');
        }
        console.log('✓ Member history works');

        console.log('-- Changing the member password');
        const passwordChangeResponse = await request('/auth/change-password', {
            method: 'POST',
            headers: memberHeaders,
            body: JSON.stringify({
                currentPassword: TEST_PASSWORD,
                newPassword: MEMBER_UPDATED_PASSWORD,
            }),
        });
        if (!passwordChangeResponse.message) {
            throw new Error('Password change did not return success');
        }
        console.log('✓ Self-service password change works');

        console.log('-- Logging in with the new member password');
        const updatedMemberLoginData = await request('/auth/login', {
            method: 'POST',
            body: JSON.stringify({
                email: memberData.email,
                password: MEMBER_UPDATED_PASSWORD,
            }),
        });
        const updatedMemberHeaders = { Authorization: `Bearer ${updatedMemberLoginData.token}` };
        console.log('✓ Member can log in with the updated password');

        console.log('-- Renewing the active loan as the Member');
        const renewedTransaction = await request('/transactions/renew', {
            method: 'POST',
            headers: updatedMemberHeaders,
            body: JSON.stringify({
                transactionId: issuedTransaction._id,
                extraDays: 7,
            }),
        });
        if (renewedTransaction.status !== 'Renewed') {
            throw new Error('Renewal did not update the transaction status');
        }
        console.log('✓ Loan renewed');

        console.log('-- Fetching transaction reports');
        const transactions = await request('/transactions', {
            method: 'GET',
            headers: authHeaders,
        });
        if (!transactions.some((transaction) => transaction._id === issuedTransaction._id)) {
            throw new Error('Issued transaction missing from transaction report');
        }
        console.log('✓ Transaction reporting works');

        console.log('-- Returning the book');
        const returnedTransaction = await request('/transactions/return', {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
                transactionId: issuedTransaction._id,
            }),
        });
        if (returnedTransaction.status !== 'Returned') {
            throw new Error('Return flow did not complete');
        }
        console.log('✓ Return flow works');

        console.log('-- Fetching user directory');
        const users = await request('/users', {
            method: 'GET',
            headers: authHeaders,
        });
        if (!users.some((managedUser) => managedUser._id === memberData._id)) {
            throw new Error('Created member missing from user directory');
        }
        console.log('✓ User management list works');

        console.log('-- Suspending the member');
        const suspendedMember = await request(`/users/${memberData._id}`, {
            method: 'PUT',
            headers: authHeaders,
            body: JSON.stringify({
                status: 'Suspended',
            }),
        });
        if (suspendedMember.status !== 'Suspended') {
            throw new Error('Suspend flow did not update member status');
        }
        console.log('✓ Member suspension works');

        console.log('-- Confirming suspended members cannot log in');
        try {
            await request('/auth/login', {
                method: 'POST',
                body: JSON.stringify({
                    email: memberData.email,
                    password: MEMBER_UPDATED_PASSWORD,
                }),
            });
            throw new Error('Suspended member login unexpectedly succeeded');
        } catch (error) {
            if (error.message === 'Suspended member login unexpectedly succeeded') {
                throw error;
            }
            if (!error.message.includes('Account suspended')) {
                throw error;
            }
        }
        console.log('✓ Suspended member login is blocked');

        console.log('-- Reactivating the member');
        const reactivatedMember = await request(`/users/${memberData._id}`, {
            method: 'PUT',
            headers: authHeaders,
            body: JSON.stringify({
                status: 'Active',
            }),
        });
        if (reactivatedMember.status !== 'Active') {
            throw new Error('Reactivate flow did not update member status');
        }
        console.log('✓ Member reactivation works');

        console.log('-- Resetting the member password as Admin');
        const resetPasswordResponse = await request(`/users/${memberData._id}/password`, {
            method: 'PUT',
            headers: authHeaders,
            body: JSON.stringify({
                newPassword: MEMBER_RESET_PASSWORD,
            }),
        });
        if (!resetPasswordResponse.message) {
            throw new Error('Admin password reset did not return success');
        }
        console.log('✓ Staff password reset works');

        console.log('-- Logging in with the reset member password');
        const resetMemberLoginData = await request('/auth/login', {
            method: 'POST',
            body: JSON.stringify({
                email: memberData.email,
                password: MEMBER_RESET_PASSWORD,
            }),
        });
        if (!resetMemberLoginData.token) {
            throw new Error('Member cannot log in after admin password reset');
        }
        console.log('✓ Member can log in with the reset password');

        console.log('\n✅ BACKEND WORKFLOW TEST PASSED');
    } catch (error) {
        console.error('\n❌ TEST FAILED:', error.message);
        process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
    }
}

runTests();
