const Book = require('../models/Book');
const Transaction = require('../models/Transaction');

const ACTIVE_TRANSACTION_STATUSES = ['Issued', 'Renewed'];
const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const parsePositiveInteger = (value, fieldName) => {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1) {
        throw new Error(`${fieldName} must be a positive whole number`);
    }
    return parsed;
};

const parseOptionalYear = (value) => {
    if (value === undefined || value === null || value === '') {
        return undefined;
    }

    const parsed = Number(value);
    const currentYear = new Date().getFullYear() + 1;
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > currentYear) {
        throw new Error('Published year is invalid');
    }

    return parsed;
};

// @desc    Get all books
// @route   GET /api/books
// @access  Public (or Member)
const getBooks = async (req, res) => {
    try {
        const keyword = req.query.keyword
            ? {
                $or: [
                    { title: { $regex: escapeRegex(req.query.keyword), $options: 'i' } },
                    { author: { $regex: escapeRegex(req.query.keyword), $options: 'i' } },
                    { isbn: { $regex: escapeRegex(req.query.keyword), $options: 'i' } },
                    { category: { $regex: escapeRegex(req.query.keyword), $options: 'i' } },
                ],
            }
            : {};

        const books = await Book.find({ ...keyword }).sort({ title: 1 });
        res.status(200).json(books);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server Error fetching books' });
    }
};

// @desc    Get single book
// @route   GET /api/books/:id
// @access  Public
const getBookById = async (req, res) => {
    try {
        const book = await Book.findById(req.params.id);

        if (book) {
            res.status(200).json(book);
        } else {
            res.status(404).json({ message: 'Book not found' });
        }
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server Error fetching book' });
    }
};

// @desc    Add a book
// @route   POST /api/books
// @access  Private (Admin, Librarian)
const createBook = async (req, res) => {
    try {
        const { title, author, isbn, category, publishedYear, totalCopies, location } = req.body;

        if (!title || !author || !isbn || !category || totalCopies === undefined) {
            return res.status(400).json({ message: 'Please provide all required fields' });
        }

        const parsedTotalCopies = parsePositiveInteger(totalCopies, 'Total copies');
        const parsedPublishedYear = parseOptionalYear(publishedYear);
        const normalizedIsbn = isbn.trim();

        const bookExists = await Book.findOne({ isbn: normalizedIsbn });
        if (bookExists) {
            return res.status(400).json({ message: 'Book with this ISBN already exists' });
        }

        const book = new Book({
            title: title.trim(),
            author: author.trim(),
            isbn: normalizedIsbn,
            category: category.trim(),
            publishedYear: parsedPublishedYear,
            totalCopies: parsedTotalCopies,
            availableCopies: parsedTotalCopies,
            location: location?.trim()
        });

        const createdBook = await book.save();
        res.status(201).json(createdBook);
    } catch (error) {
        console.error(error);
        res.status(400).json({ message: error.message || 'Server Error creating book' });
    }
};

// @desc    Update a book
// @route   PUT /api/books/:id
// @access  Private (Admin, Librarian)
const updateBook = async (req, res) => {
    try {
        const { title, author, isbn, category, publishedYear, totalCopies, location } = req.body;

        const book = await Book.findById(req.params.id);

        if (book) {
            if (isbn && isbn.trim() !== book.isbn) {
                const isbnExists = await Book.findOne({ isbn: isbn.trim(), _id: { $ne: book._id } });
                if (isbnExists) {
                    return res.status(400).json({ message: 'Book with this ISBN already exists' });
                }
            }

            const activeLoans = await Transaction.countDocuments({
                book: book._id,
                status: { $in: ACTIVE_TRANSACTION_STATUSES },
            });

            const nextTotalCopies = totalCopies !== undefined
                ? parsePositiveInteger(totalCopies, 'Total copies')
                : book.totalCopies;

            if (nextTotalCopies < activeLoans) {
                return res.status(400).json({ message: 'Total copies cannot be less than the number of issued copies' });
            }

            book.title = title?.trim() || book.title;
            book.author = author?.trim() || book.author;
            book.isbn = isbn?.trim() || book.isbn;
            book.category = category?.trim() || book.category;
            book.publishedYear = publishedYear !== undefined ? parseOptionalYear(publishedYear) : book.publishedYear;
            book.location = location?.trim() || book.location;
            book.totalCopies = nextTotalCopies;
            book.availableCopies = nextTotalCopies - activeLoans;

            const updatedBook = await book.save();
            res.status(200).json(updatedBook);
        } else {
            res.status(404).json({ message: 'Book not found' });
        }
    } catch (error) {
        console.error(error);
        res.status(400).json({ message: error.message || 'Server Error updating book' });
    }
};

// @desc    Delete a book
// @route   DELETE /api/books/:id
// @access  Private (Admin, Librarian)
const deleteBook = async (req, res) => {
    try {
        const book = await Book.findById(req.params.id);

        if (book) {
            const activeLoans = await Transaction.countDocuments({
                book: book._id,
                status: { $in: ACTIVE_TRANSACTION_STATUSES },
            });

            if (activeLoans > 0) {
                return res.status(400).json({ message: 'Cannot delete a book that is currently issued' });
            }

            await Book.deleteOne({ _id: book._id });
            res.status(200).json({ message: 'Book removed' });
        } else {
            res.status(404).json({ message: 'Book not found' });
        }
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: 'Server Error deleting book' });
    }
}

module.exports = {
    getBooks,
    getBookById,
    createBook,
    updateBook,
    deleteBook
};
