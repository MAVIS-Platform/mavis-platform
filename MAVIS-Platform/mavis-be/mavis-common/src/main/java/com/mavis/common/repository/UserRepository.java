package com.mavis.common.repository;

import com.mavis.common.entity.User;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.stereotype.Repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface UserRepository extends JpaRepository<User, UUID> {
    @EntityGraph(attributePaths = {"role"})
    Optional<User> findWithRoleById(UUID id);

    @EntityGraph(attributePaths = {"role"})
    Optional<User> findByEmail(String email);

    @EntityGraph(attributePaths = {"role"})
    Optional<User> findByEmailIgnoreCase(String email);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<User> findForUpdateByEmail(String email);

    boolean existsByEmail(String email);

    Optional<User> findFirstByOrderByCreatedAtAsc();

    @EntityGraph(attributePaths = {"role"})
    List<User> findByEmailIn(Collection<String> emails);

    @EntityGraph(attributePaths = {"role"})
    List<User> findAllByOrderByCreatedAtDesc();

    @Query("SELECT UPPER(COALESCE(u.status, '')), UPPER(COALESCE(r.code, '')), COUNT(u) FROM User u LEFT JOIN u.role r GROUP BY UPPER(COALESCE(u.status, '')), UPPER(COALESCE(r.code, ''))")
    List<Object[]> countUsersGroupedByStatusAndRole();
}

