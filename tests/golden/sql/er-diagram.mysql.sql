-- Library lending — ER
-- MySQL / MariaDB

CREATE TABLE Branch (
    id int NOT NULL,
    name varchar(80) NOT NULL,
    city varchar(60),
    PRIMARY KEY (id),
    UNIQUE (name)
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
    homeBranchId int,
    PRIMARY KEY (id),
    UNIQUE (cardNumber),
    CONSTRAINT fk_Member_homeBranchId FOREIGN KEY (homeBranchId) REFERENCES Branch (id)
);

CREATE TABLE Copy (
    id int NOT NULL,
    isbn char(13) NOT NULL,
    branchId int NOT NULL,
    shelf varchar(20),
    PRIMARY KEY (id),
    CONSTRAINT fk_Copy_isbn FOREIGN KEY (isbn) REFERENCES Title (isbn),
    CONSTRAINT fk_Copy_branchId FOREIGN KEY (branchId) REFERENCES Branch (id)
);

CREATE TABLE Loan (
    id int NOT NULL,
    memberId int NOT NULL,
    takenOn date DEFAULT CURRENT_DATE NOT NULL,
    dueOn date NOT NULL,
    PRIMARY KEY (id),
    CONSTRAINT fk_Loan_memberId FOREIGN KEY (memberId) REFERENCES Member (id)
);

CREATE TABLE LoanItem (
    loanId int NOT NULL,
    lineNo int NOT NULL,
    copyId int NOT NULL,
    returnedOn date,
    PRIMARY KEY (loanId, lineNo),
    CONSTRAINT fk_LoanItem_loanId FOREIGN KEY (loanId) REFERENCES Loan (id),
    CONSTRAINT fk_LoanItem_copyId FOREIGN KEY (copyId) REFERENCES Copy (id)
);
