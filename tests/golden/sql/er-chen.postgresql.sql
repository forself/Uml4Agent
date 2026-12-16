-- Library lending — ER (Chen)
-- PostgreSQL

CREATE TABLE Branch (
    id int NOT NULL,
    name varchar(80) NOT NULL,
    city varchar(60),
    PRIMARY KEY (id)
);

CREATE TABLE Title (
    isbn char(13) NOT NULL,
    name varchar(200) NOT NULL,
    author varchar(120),
    PRIMARY KEY (isbn)
);

CREATE TABLE Member (
    id int NOT NULL,
    cardNumber char(10) NOT NULL,
    name varchar(80) NOT NULL,
    Branch_id int,
    PRIMARY KEY (id),
    UNIQUE (cardNumber),
    CONSTRAINT fk_Member_Branch_id FOREIGN KEY (Branch_id) REFERENCES Branch (id)
);

CREATE TABLE Copy (
    id int NOT NULL,
    shelf varchar(20),
    Title_isbn char(13) NOT NULL,
    Branch_id int NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT fk_Copy_Title_isbn FOREIGN KEY (Title_isbn) REFERENCES Title (isbn),
    CONSTRAINT fk_Copy_Branch_id FOREIGN KEY (Branch_id) REFERENCES Branch (id)
);

-- the values of Title.genres
CREATE TABLE Title_genres (
    Title_isbn char(13) NOT NULL,
    genres varchar(40) NOT NULL,
    PRIMARY KEY (Title_isbn, genres),
    CONSTRAINT fk_Title_genres_Title_isbn FOREIGN KEY (Title_isbn) REFERENCES Title (isbn)
);

CREATE TABLE Loan (
    id int NOT NULL,
    takenOn date NOT NULL,
    dueOn date NOT NULL,
    Member_id int NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT fk_Loan_Member_id FOREIGN KEY (Member_id) REFERENCES Member (id)
);

-- many-to-many: reserves
CREATE TABLE Member_Title (
    Member_id int NOT NULL,
    Title_isbn char(13) NOT NULL,
    PRIMARY KEY (Member_id, Title_isbn),
    CONSTRAINT fk_Member_Title_Member_id FOREIGN KEY (Member_id) REFERENCES Member (id),
    CONSTRAINT fk_Member_Title_Title_isbn FOREIGN KEY (Title_isbn) REFERENCES Title (isbn)
);

CREATE TABLE LoanItem (
    lineNo int NOT NULL,
    returnedOn date,
    Loan_id int NOT NULL,
    Copy_id int NOT NULL,
    PRIMARY KEY (Loan_id, lineNo),
    CONSTRAINT fk_LoanItem_Loan_id FOREIGN KEY (Loan_id) REFERENCES Loan (id),
    CONSTRAINT fk_LoanItem_Copy_id FOREIGN KEY (Copy_id) REFERENCES Copy (id)
);

-- not written: Member.loanCount: a derived attribute is computed, not stored
-- column added: Loan.Member_id for "takes" (Member – Loan)
-- column added: Member.Branch_id for "home of" (Branch – Member)
-- column added: LoanItem.Loan_id for "lists" (Loan – LoanItem)
-- column added: Copy.Title_isbn for "has" (Title – Copy)
-- column added: Copy.Branch_id for "holds" (Branch – Copy)
-- column added: LoanItem.Copy_id for "lent as" (Copy – LoanItem)
